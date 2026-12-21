import { expect, it } from 'vitest';
import { initializeLeague, readSeason, readTeam } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { postgameReviewWrites } from '#server/baseball/league/analysis/postgame';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { readManagedCohesion } from './roster.ts';
import type { ClubAnalysis } from '#server/baseball/league/analysis/pregame';
import { assignContractedPlayer } from '#server/baseball/players/memberships';
import { inTransaction } from '#server/infrastructure/storage/database';

it('refreshes ordinary roster estimates and excludes farm clubs', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 16, preset: 'short' });
  const season = readSeason(db)!;
  const team = String(
    db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(season.id)!
      .team_id,
  );
  const before = readManagedCohesion(db, team, season.id)!;
  expect(readTeam(db, team, season.leagueId)?.cohesion).toBe(before.band);
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.interests',json('["shared"]'),'$.quirks',json('[]'))
    WHERE id IN (SELECT id FROM club_roster WHERE team_id=? AND retired=0)`,
  ).run(team);
  const after = readManagedCohesion(db, team, season.id)!;
  expect(after.band).toBe('supportive');
  expect(readTeam(db, team, season.leagueId)?.cohesion).toBe('supportive');
  const member = db
    .prepare(
      `SELECT m.player_id,m.slot FROM player_memberships m
    JOIN player_contracts c ON c.player_id=m.player_id AND c.status='active' AND c.team_id=m.team_id
    WHERE m.team_id=? AND m.ended_at IS NULL LIMIT 1`,
    )
    .get(team)!;
  const id = String(member.player_id);
  inTransaction(db, () => assignContractedPlayer(db, id, null, undefined, team, 100));
  expect(readManagedCohesion(db, team, season.id)?.players.some((p) => p.id === id)).toBe(false);
  inTransaction(db, () => assignContractedPlayer(db, id, team, Number(member.slot), team, 101));
  expect(readManagedCohesion(db, team, season.id)?.players.some((p) => p.id === id)).toBe(true);
  db.prepare("UPDATE leagues SET competition_kind='farm' WHERE id=?").run(season.leagueId);
  expect(readManagedCohesion(db, team, season.id)).toBeUndefined();
});

it('freezes fit and applies it only to recorded participants on stat-counting games', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 17, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      `SELECT id,slate,home_team_id AS home,away_team_id AS away
    FROM scheduled_games WHERE season_id=? ORDER BY slate,slot LIMIT 1`,
    )
    .get(season.id)!;
  const fixture = {
    id: String(game.id),
    seasonId: season.id,
    awaySeasonId: null,
    homeId: String(game.home),
    awayId: String(game.away),
    scheduledAt: null,
    phase: 'regular' as const,
  };
  const frozen = freezeGame(
    db,
    new Map([[season.id, season]]),
    fixture,
    Number(game.slate),
    undefined,
    { modifiers: true, quirks: true },
  );
  expect(frozen.analysis?.away.cohesion?.version).toBe('cohesion-v1');
  const disabled = freezeGame(
    db,
    new Map([[season.id, season]]),
    fixture,
    Number(game.slate),
    undefined,
    { modifiers: true, quirks: false },
  );
  expect(disabled.analysis?.away.cohesion).toBeUndefined();
  const restored = JSON.parse(JSON.stringify(frozen)) as FrozenGame;
  const id = restored.fixture.away.lineup[0].id;
  const cold = { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 80 };
  const away = restored.analysis!.away;
  const awayTeam = restored.fixture.away;
  const clear = <T extends { quirks?: readonly unknown[] }>(player: T) => ({
    ...player,
    quirks: [],
  });
  const fixtureAway = {
    ...awayTeam,
    managerStrategy: undefined,
    lineup: awayTeam.lineup.map(clear),
    startingPitcher: clear(awayTeam.startingPitcher),
    available: {
      bench: (awayTeam.available?.bench ?? []).map(clear),
      relief: (awayTeam.available?.relief ?? []).map(clear),
    },
  };
  const modified: FrozenGame = {
    ...restored,
    fixture: { ...restored.fixture, away: fixtureAway },
    analysis: {
      ...restored.analysis!,
      away: {
        ...away,
        subjects: { ...away.subjects, [id]: { modifiers: [cold], cooldown: 0, appearances: 0 } },
        cohesion: {
          version: 'cohesion-v1',
          recoveryInnings: 0.5,
          individuals: {
            [id]: { interests: 0.25, hothead: 0, jealousy: 0, leadership: 0, fit: 0.25 },
          },
        },
      },
    },
  };
  const playback = createPlayback(modified);
  while (playback.snapshot().status !== 'final') playback.advance();
  const final = playback.snapshot();
  if (final.status !== 'final') throw new Error('Expected final');
  const finalResult = final.result;
  const without = {
    ...modified,
    analysis: {
      ...modified.analysis!,
      away: {
        ...modified.analysis!.away,
        cohesion: undefined,
      },
    },
  };
  function review(game: FrozenGame, result = finalResult) {
    const writes = postgameReviewWrites('test', game, result);
    return JSON.parse(String(writes[0].values[3])) as ClubAnalysis;
  }
  const normal = review(without).subjects[id].modifiers.find(({ kind }) => kind === 'cold')!;
  const adjusted = review(modified).subjects[id].modifiers.find(({ kind }) => kind === 'cold')!;
  expect(normal.remainingInnings - adjusted.remainingInnings).toBeCloseTo(0.125);
  const negative = {
    ...modified,
    analysis: {
      ...modified.analysis!,
      away: {
        ...modified.analysis!.away,
        cohesion: {
          ...modified.analysis!.away.cohesion!,
          individuals: {
            [id]: { interests: 0, hothead: -0.25, jealousy: 0, leadership: 0, fit: -0.25 },
          },
        },
      },
    },
  };
  expect(
    review(negative).subjects[id].modifiers[0].remainingInnings - normal.remainingInnings,
  ).toBeCloseTo(0.125);
  const switched = {
    ...modified,
    fixture: { ...modified.fixture, differentiation: { modifiers: true, quirks: false } },
  };
  expect(review(switched).subjects[id]).toEqual(
    review({ ...switched, analysis: without.analysis }).subjects[id],
  );
  const noModifiers = {
    ...modified,
    fixture: { ...modified.fixture, differentiation: { modifiers: false, quirks: true } },
  };
  expect(review(noModifiers).subjects[id]).toEqual(
    review({ ...noModifiers, analysis: without.analysis }).subjects[id],
  );
  const benchId = 'test-unused-bench';
  const benchPlayer = { ...fixtureAway.lineup[0], id: benchId };
  const withBench: FrozenGame = {
    ...modified,
    fixture: {
      ...modified.fixture,
      away: {
        ...fixtureAway,
        available: {
          ...fixtureAway.available,
          bench: [...fixtureAway.available.bench, benchPlayer],
        },
      },
    },
    analysis: {
      ...modified.analysis!,
      away: {
        ...modified.analysis!.away,
        subjects: {
          ...modified.analysis!.away.subjects,
          [benchId]: { modifiers: [cold], cooldown: 0, appearances: 0 },
        },
        cohesion: {
          ...modified.analysis!.away.cohesion!,
          individuals: {
            ...modified.analysis!.away.cohesion!.individuals,
            [benchId]: { interests: 0.25, hothead: 0, jealousy: 0, leadership: 0, fit: 0.25 },
          },
        },
      },
    },
  };
  const benchNormal = review({
    ...withBench,
    analysis: {
      ...withBench.analysis!,
      away: {
        ...withBench.analysis!.away,
        cohesion: undefined,
      },
    },
  }).subjects[benchId].modifiers[0].remainingInnings;
  expect(review(withBench).subjects[benchId].modifiers[0].remainingInnings).toBe(benchNormal);
  const substituted = {
    ...finalResult,
    substitutions: [
      ...(finalResult.substitutions ?? []),
      {
        sequence: 9999,
        inning: 1,
        batting: 'away' as const,
        afterPlateAppearances: 0,
        changes: [
          {
            team: 'away' as const,
            outgoingId: id,
            incomingId: benchId,
            position: 'PH' as const,
            reason: 'pinchHit' as const,
          },
        ],
      },
    ],
  };
  expect(
    review(withBench, substituted).subjects[benchId].modifiers[0].remainingInnings,
  ).toBeCloseTo(benchNormal - 0.125);
  const forfeit = {
    ...final.result,
    forfeit: {
      losingSide: 'away' as const,
      inning: 1,
      stage: 'inGame' as const,
      countsStats: false,
    },
  };
  expect(review(modified, forfeit).subjects[id]).toEqual(review(without, forfeit).subjects[id]);
  expect(review(modified)).toEqual(review(modified));
});
