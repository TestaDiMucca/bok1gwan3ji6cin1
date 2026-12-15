import { describe, expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import {
  emergencyDefense,
  pitcherBattingProfile,
} from '#simulation/decisions/managers/emergency-pitcher';
import { playGame } from '#simulation/game';
import { createScorecard } from '#simulation/scoring/score-game';
import { fieldingLineup } from '#simulation/rules/assignments';
import { activeFielders, createActiveClubs } from './active-clubs.ts';
import { canUseEmergencyPitcher, regulationReached } from './emergency-lineup.ts';
import { openingState } from '#simulation/rules/game-flow';

function nonDh(team: ExhibitionTeam): ExhibitionTeam {
  const starter = { ...team.startingPitcher, trainedPitcher: true };
  return {
    ...team,
    startingPitcher: starter,
    available: { bench: [], relief: [] },
    lineup: [
      ...team.lineup.filter(({ position }) => position !== 'DH'),
      { ...starter, position: 'P' },
    ],
  };
}

const thin = {
  ...exhibitionFixture,
  seed: 2002,
  away: nonDh(exhibitionFixture.away),
  home: nonDh(exhibitionFixture.home),
  rules: { ...exhibitionFixture.rules, designatedHitter: false },
} satisfies ExhibitionFixture;

describe('emergency pitchers and alignments', () => {
  it('moves a trained active two-way fielder to the mound in a close early game after a legal hook', () => {
    const team = exhibitionFixture.home;
    const fielder = team.lineup.find(({ position }) => position === '2B')!;
    const skill = {
      role: 'pitcher' as const,
      pitchingProfile: { command: 0.6 },
      repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
    };
    const card = team.lineup.map((player) =>
      player.id === fielder.id
        ? { ...player, twoWay: skill }
        : player.position === 'DH'
          ? { ...player, trainedPositions: ['2B' as const] }
          : player,
    );
    const fixture = {
      ...exhibitionFixture,
      home: { ...team, lineup: card, available: { bench: [], relief: [] } },
    };
    const tuning = {
      ...standardV5.staff,
      manager: { ...standardV5.staff.manager, hookThreshold: 0, preservation: 0 },
    };
    const clubs = createActiveClubs(fixture, tuning, createScorecard(fixture, 3), true);
    const state = { ...openingState, inning: 2 };
    for (let i = 0; i < 2; i++) clubs.settle('home', 0, true, false);
    expect(clubs.prepare(state, true).changes).toEqual([]);
    clubs.settle('home', 0, true, false);
    const changed = clubs.prepare(state, true);
    expect(changed.forfeit).toBeUndefined();
    expect(changed.changes).toContainEqual(
      expect.objectContaining({ incomingId: fielder.id, position: 'P', reason: 'workload' }),
    );
    const next = clubs.fixture().home;
    expect(next.startingPitcher).toMatchObject({
      id: fielder.id,
      pitchingProfile: skill.pitchingProfile,
      repertoire: skill.repertoire,
    });
    expect(next.lineup.some(({ position }) => position === 'DH')).toBe(false);
    expect(new Set(Object.values(activeFielders(next))).size).toBe(9);
    expect(new Set(next.lineup.map(({ id }) => id)).size).toBe(9);
  });

  it('declines a trained fielder mound move when the vacated position has no trained coverage', () => {
    const team = exhibitionFixture.home;
    const card = team.lineup.map((player) => ({
      ...player,
      secondaryPositions: [],
      trainedPositions:
        player.position === 'DH' || player.position === 'P' ? [] : [player.position],
      ...(player.position === '2B' && {
        twoWay: {
          role: 'pitcher' as const,
          pitchingProfile: { command: 0.6 },
          repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
        },
      }),
    }));
    const fixture = {
      ...exhibitionFixture,
      home: { ...team, lineup: card, available: { bench: [], relief: [] } },
    };
    const tuning = {
      ...standardV5.staff,
      manager: { ...standardV5.staff.manager, hookThreshold: 0, preservation: 0 },
    };
    const clubs = createActiveClubs(fixture, tuning, createScorecard(fixture, 3), true);
    for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
    expect(clubs.prepare({ ...openingState, inning: 2 }, true).changes).toEqual([]);
    expect(clubs.fixture().home.startingPitcher.id).toBe(team.startingPitcher.id);
  });

  it('allows extras, either sign of the frozen blowout margin, and genuine injuries independently', () => {
    for (const lead of [-8, 8]) expect(canUseEmergencyPitcher(4, 9, lead, false)).toBe(true);
    for (const lead of [-7, 7]) expect(canUseEmergencyPitcher(4, 9, lead, false)).toBe(false);
    expect(canUseEmergencyPitcher(10, 9, 0, false)).toBe(true);
    expect(canUseEmergencyPitcher(5, 9, 0, true)).toBe(true);
    expect(canUseEmergencyPitcher(5, 9, 4, false, 4)).toBe(true);
  });

  it('atomically uses nine defenders and keeps the batting slots when an active fielder pitches', () => {
    const tuning = {
      ...standardV5,
      staff: {
        ...standardV5.staff,
        manager: { ...standardV5.staff.manager, hookThreshold: 0, preservation: 0 },
      },
    };
    const fixture = { ...thin, rules: { ...thin.rules, regulationInnings: 2 } };
    const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
    const switched = frames.find(({ event }) =>
      event.substitutions?.some(({ reason }) => reason === 'emergencyPitcher'),
    );
    expect(switched?.event.inning).toBeGreaterThan(2);
    expect(switched?.event.substitutions).toMatchObject([
      {
        incomingId: thin.home.lineup[0].id,
        outgoingId: thin.home.lineup[0].id,
        slot: 0,
        position: 'P',
      },
      {
        incomingId: thin.home.startingPitcher.id,
        outgoingId: thin.home.startingPitcher.id,
        slot: 8,
        position: '2B',
      },
    ]);
    expect(new Set(Object.values(switched?.event.fielders ?? {})).size).toBe(9);
  });

  it('uses the position-playing DH card legally and leaves the opponent’s DH intact after a pitcher injury', () => {
    const score = createScorecard(exhibitionFixture, 3);
    const club = createActiveClubs(exhibitionFixture, standardV5.staff, score, true);
    const { changes, forfeit } = club.prepare(openingState, true, true);
    const fixture = club.fixture();
    expect(forfeit).toBeUndefined();
    expect(changes).toContainEqual(
      expect.objectContaining({ team: 'home', position: 'P', reason: 'injuredPitcher' }),
    );
    expect(fixture.home.lineup.some(({ position }) => position === 'DH')).toBe(false);
    expect(fixture.away.lineup.some(({ position }) => position === 'DH')).toBe(true);
    expect(new Set(Object.values(activeFielders(fixture.home))).size).toBe(9);
    expect(fixture.home.startingPitcher.trainedPitcher).toBe(false);
  });

  it('keeps a healthy unused pitcher eligible after he pinch-hits in the pitcher slot', () => {
    const reserve = {
      ...thin.away.startingPitcher,
      id: 'experienced-reliever',
      pitcherBattingFamiliarity: 1,
      repertoire: exhibitionPitching.away,
      workloadRole: 'short' as const,
    };
    const fixture = {
      ...thin,
      away: { ...thin.away, available: { bench: [], relief: [reserve] } },
    };
    const score = createScorecard(fixture, 3);
    const club = createActiveClubs(fixture, standardV5.staff, score, true);
    const offense = {
      ...openingState,
      inning: 8,
      nextBatter: { away: 8, home: 0 },
      runs: { away: 0, home: 1 },
    };
    expect(club.prepare(offense, true).changes).toContainEqual(
      expect.objectContaining({ incomingId: reserve.id, position: 'PH' }),
    );
    const defense = { ...offense, batting: 'home' as const };
    expect(club.prepare(defense, true).changes).toContainEqual(
      expect.objectContaining({ incomingId: reserve.id, position: 'P' }),
    );
    expect(club.fixture().away.lineup[8]).toMatchObject({ id: reserve.id, position: 'P' });
    expect(club.fixture().away.startingPitcher.id).toBe(reserve.id);
  });

  it('permits one club to decline the DH while the other continues using it', () => {
    const mixed = { ...exhibitionFixture, home: thin.home };
    const game = [...playGame(mixed, exhibitionPitching, standardV5, 7)];
    const batting = game.flatMap(({ event }) => (event.play ? [event.play.batterId] : []));
    expect(batting).toContain(mixed.home.startingPitcher.id);
    expect(batting).not.toContain(mixed.away.startingPitcher.id);
  });

  it.each([
    { inning: 2, countsStats: false },
    { inning: 6, countsStats: true },
  ])(
    'returns a no-pitch forfeit in inning $inning when every defensive option is exhausted',
    ({ inning, countsStats }) => {
      const game = playGame(thin, exhibitionPitching, standardV5, 7, 3, {
        injuredPitcher: (event) => event.side === 'home' && event.inning === inning,
      });
      let latestSequence = 0;
      for (let next = game.next(); ; next = game.next()) {
        if (next.done) {
          expect(next.value).toMatchObject({
            forfeit: { losingSide: 'home', inning, stage: 'inGame', countsStats },
            result: { forfeit: { losingSide: 'home', countsStats } },
          });
          expect(latestSequence).toBeGreaterThan(0);
          break;
        }
        expect(next.value.event.inning).toBeLessThan(inning);
        latestSequence = next.value.event.sequence;
      }
    },
  );

  it('applies MLB’s fifth-inning home exception only when a run actually ties the game or the home side leads', () => {
    const bottom = { ...openingState, inning: 5, batting: 'home' as const };
    expect(regulationReached(bottom, 9)).toBe(false);
    expect(regulationReached({ ...bottom, runs: { home: 1, away: 1 } }, 9, 1)).toBe(true);
    expect(regulationReached({ ...bottom, runs: { home: 1, away: 0 } }, 9)).toBe(true);
    expect(regulationReached({ ...bottom, inning: 6 }, 9)).toBe(true);
  });

  it('keeps the pitcher batting tier after a switch to the outfield and only applies modest familiarity', () => {
    const batter = {
      ...exhibitionFixture.home.lineup.find(({ position }) => position === 'CF')!,
      position: 'CF' as const,
      trainedPitcher: true,
    };
    const familiar = pitcherBattingProfile(
      standardV5.pitcherBatting,
      { ...batter, pitcherBattingFamiliarity: 1 },
      true,
    );
    const unfamiliar = pitcherBattingProfile(
      standardV5.pitcherBatting,
      { ...batter, pitcherBattingFamiliarity: 0 },
      true,
    );
    expect(familiar!.batting.zoneContactRate).toBeGreaterThan(unfamiliar!.batting.zoneContactRate);
    expect(familiar!.batting.zoneContactRate - unfamiliar!.batting.zoneContactRate).toBeLessThan(
      0.07,
    );
    expect(
      pitcherBattingProfile(
        standardV5.pitcherBatting,
        { ...batter, trainedPitcher: false, position: 'P' },
        true,
      ),
    ).toBeUndefined();
    const team = exhibitionFixture.home;
    const catcher = team.lineup.find(({ position }) => position === 'C')!;
    const patchedTeam = {
      ...team,
      lineup: team.lineup.map((player) =>
        player.id === catcher.id ? { ...player, unfamiliarPosition: true } : player,
      ),
    };
    const emergencyCatcher = emergencyDefense(patchedTeam).lineup.find(
      ({ id }) => id === catcher.id,
    )!;
    expect(emergencyCatcher.fieldingProfile!.exchange).toBeLessThan(
      catcher.fieldingProfile?.exchange ?? 0,
    );
    expect(emergencyCatcher.battingProfile).toEqual(catcher.battingProfile);
  });

  it('moderates secondary-role penalties only for a frozen two-way pitcher', () => {
    const batter = {
      ...exhibitionFixture.home.lineup[0],
      position: '2B' as const,
      trainedPitcher: true,
      unfamiliarPosition: true,
    };
    const twoWay = {
      ...batter,
      twoWay: {
        role: 'batter' as const,
        position: batter.position,
        bats: 'right' as const,
        battingProfile: { contact: 0 },
        penaltyScale: 0.5,
      },
    };
    const ordinary = pitcherBattingProfile(standardV5.pitcherBatting, batter, true, standardV5)!;
    const improved = pitcherBattingProfile(standardV5.pitcherBatting, twoWay, true, standardV5)!;
    expect(improved.batting.zoneContactRate).toBeGreaterThan(ordinary.batting.zoneContactRate);
    expect(improved.batting.zoneContactRate).toBeLessThan(standardV5.batter.zoneContactRate);
    const withFielder = (player: typeof batter) => {
      return {
        ...exhibitionFixture.home,
        assignments: undefined,
        lineup: exhibitionFixture.home.lineup.map((fielder) =>
          fielder.id === player.id ? player : fielder,
        ),
      };
    };
    const full = emergencyDefense(withFielder(batter)).lineup[0];
    const partial = emergencyDefense(withFielder(twoWay)).lineup[0];
    expect(partial.fieldingProfile!.handling).toBeGreaterThan(full.fieldingProfile!.handling!);
    expect(partial.fieldingProfile!.handling).toBeLessThan(batter.fieldingProfile?.handling ?? 0);
  });

  it('applies unfamiliar-position penalties to assigned fielders outside the batting order', () => {
    const team = exhibitionFixture.home;
    const original = team.lineup[0];
    const assigned = {
      ...original,
      id: 'assigned-unfamiliar-catcher',
      position: 'DH' as const,
      unfamiliarPosition: true,
    };
    const fielders = {
      ...Object.fromEntries(
        team.lineup
          .filter(({ position }) => position !== 'DH')
          .map(({ id, position }) => [position, id]),
      ),
      C: assigned.id,
      P: team.startingPitcher.id,
    };
    const card = {
      ...team,
      available: { bench: [assigned], relief: [] },
      assignments: {
        battingOrder: team.lineup.map(({ id }) => id),
        fielders,
      },
    };
    const emergency = emergencyDefense(card);
    const adjustedBench = emergency.available?.bench[0];
    const adjustedCatcher = fieldingLineup(emergency).find(({ position }) => position === 'C');

    expect(adjustedBench?.position).toBe('DH');
    expect(adjustedBench?.fieldingProfile?.handling).toBeLessThan(
      assigned.fieldingProfile?.handling ?? 0,
    );
    expect(adjustedCatcher?.fieldingProfile?.handling).toBe(
      adjustedBench?.fieldingProfile?.handling,
    );
  });
});
