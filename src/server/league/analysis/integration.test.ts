import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { differentiationPolicy } from '#data/differentiation/policy';
import type { GameEvent, GameResult } from '#models/game-result';
import type { SubjectForm } from '#models/differentiation';
import { initializeLeague, readSeason, readTeamRoster } from '#server/league/repository';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { createPlayback, type FrozenGame } from '#server/games/playback';
import {
  checkpointWrites,
  readStoredGame,
  startGameWrite,
} from '#server/league/history/game-checkpoints';
import { readInjuredList, placeOnInjuredList } from '#server/league/workload/injured-list';
import { createWriteQueue } from '#server/storage/write-queue';
import { openLeagueDatabase } from '#server/storage/database';
import { fastForwardLeague } from '#server/league/running/slate-runner';
import { workloadInjury } from '#simulation/differentiation/review';
import { freezeClubAnalysis, readClubAnalysis } from './pregame.ts';
import { postgameReviewWrites } from './postgame.ts';
import { freezeGame } from './freeze-game.ts';

it('atomically commits frozen modifiers, workload review and one injury, then revalidates the next card', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-analysis-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 24, preset: 'short' });
    const season = readSeason(db)!;
    const game = db
      .prepare(
        'SELECT id,away_team_id AS away,home_team_id AS home FROM scheduled_games ORDER BY slate,slot LIMIT 1',
      )
      .get()!;
    const id = String(game.id);
    const away = readTeamRoster(db, String(game.away))!;
    const home = readTeamRoster(db, String(game.home))!;
    const base = leagueGameInputs({
      away: { roster: away, gameNumber: 1 },
      home: { roster: home, gameNumber: 1 },
      seed: 1,
      rules: { ...JSON.parse(season.rules), regulationInnings: 1 },
      phase: 'regular',
      engine: 7,
      tuningProfile: 'standard-v8',
    });
    const policy = { ...differentiationPolicy, workloadInjuryChance: 1 };
    const starter = { ...base.fixture.away.startingPitcher, quirks: [], recentPitches: 200 };
    const seed = Array.from({ length: 1000 }, (_, i) => i).find(
      (seed) =>
        workloadInjury(seed, starter, 200, 0, false, policy) &&
        !workloadInjury(
          seed,
          base.fixture.away.lineup[0],
          0,
          base.tuning.lineup!.rest.consecutiveStarts - 1,
          false,
          policy,
        ),
    )!;
    const fixture = {
      ...base.fixture,
      seed,
      away: { ...base.fixture.away, startingPitcher: starter },
    };
    const before = readClubAnalysis(db, away.team.id, season.id);
    const [hot, cold, aggressive] = fixture.away.lineup;
    const state = (kind: 'hot' | 'cold' | 'aggressive'): SubjectForm => ({
      appearances: 0,
      cooldown: 30,
      modifiers: [{ kind, magnitude: 0.1, remainingInnings: kind === 'aggressive' ? 4 : 27 }],
    });
    const input = {
      ...before,
      starts: { [hot.id]: base.tuning.lineup!.rest.consecutiveStarts - 2 },
      subjects: {
        [hot.id]: state('hot'),
        [cold.id]: state('cold'),
        [aggressive.id]: state('aggressive'),
      },
    };
    const frozenAway = freezeClubAnalysis(db, fixture.away, input, seed, {
      modifiers: true,
      quirks: true,
    });
    const frozenHome = freezeClubAnalysis(
      db,
      fixture.home,
      readClubAnalysis(db, home.team.id, season.id),
      seed,
      { modifiers: true, quirks: true },
    );
    const frozen: FrozenGame = {
      ...base,
      engine: 7,
      tuning: { ...base.tuning, injuries: undefined },
      fixture: {
        ...fixture,
        away: frozenAway.club,
        home: frozenHome.club,
        differentiation: { modifiers: true, quirks: true },
        differentiationPolicy: policy,
      },
      analysis: { away: frozenAway.analysis, home: frozenHome.analysis },
    };
    expect(
      frozen.fixture.away.lineup.slice(0, 3).map((player) => player.modifiers?.[0].kind),
    ).toEqual(['hot', 'cold', 'aggressive']);
    const playback = createPlayback(frozen);
    const filename = join(directory, 'world.sqlite');
    const writer = createWriteQueue(filename);
    try {
      await writer.write([startGameWrite(id, frozen, playback.snapshot())]);
      const events: GameEvent[] = [];
      while (playback.snapshot().status !== 'final') {
        const event = playback.advance();
        if (event) events.push(event);
      }
      const final = playback.snapshot();
      expect(final.status).toBe('final');
      if (final.status !== 'final') throw new Error('Expected final snapshot');
      expect(final.result.away.pitching.pitches).toBeLessThan(100);
      const reviews = postgameReviewWrites(id, frozen, final.result);
      await expect(
        writer.write([
          ...checkpointWrites(id, 0, events, final, 1),
          ...reviews,
          { sql: 'INSERT INTO deliberately_missing_table VALUES (1)', values: [] },
        ]),
      ).rejects.toThrow();
      expect(db.prepare('SELECT count(*) AS count FROM game_club_reviews').get()?.count).toBe(0);
      expect(readInjuredList(db, away.team.id)).toEqual([]);
      await writer.write([...checkpointWrites(id, 0, events, final, 1), ...reviews]);
      await writer.write(reviews);
      expect(
        db.prepare('SELECT count(*) AS count FROM game_club_reviews WHERE game_id=?').get(id)
          ?.count,
      ).toBe(2);
      expect(
        db
          .prepare(
            'SELECT count(*) AS count FROM player_injuries WHERE originating_game_id=? AND player_id=?',
          )
          .get(id, starter.id)?.count,
      ).toBe(1);
      expect(readInjuredList(db, away.team.id)).toContainEqual(
        expect.objectContaining({ id: starter.id }),
      );
      const saved = readClubAnalysis(db, away.team.id, season.id);
      expect(saved.subjects[hot.id].appearances).toBe(1);
      expect(saved.subjects[hot.id].modifiers[0].remainingInnings).toBeLessThan(27);
      expect(saved.recommendations).toContain(hot.id);
      expect(readClubAnalysis(db, away.team.id, 'missing-new-season').subjects).toEqual({});
      expect(saved.samples[hot.id].role).toBe('batter');
      expect(saved.samples[hot.id].expected).not.toBe(0.32);
      // A new injury after the recommendation must still win when the normal runner builds its next opening card.
      placeOnInjuredList(db, hot.id, 2);
      const again = postgameReviewWrites(id, frozen, {
        ...final.result,
        injuries: [
          {
            side: 'away',
            playerId: starter.id,
            gamesOut: 2,
            inning: 1,
            sequence: 1,
            batting: 'home',
            afterPlateAppearances: 1,
            role: 'pitcher',
          },
        ],
      } as GameResult);
      expect(again.filter(({ sql }) => sql.includes('INSERT INTO player_injuries'))).toHaveLength(
        reviews.filter(({ sql }) => sql.includes('INSERT INTO player_injuries')).length - 1,
      );
    } finally {
      await writer.close();
    }
    db.prepare(
      "UPDATE scheduled_games SET phase='postseason' WHERE slate=2 AND (home_team_id=? OR away_team_id=?)",
    ).run(away.team.id, away.team.id);
    const removedReserve = away.bench[0].id;
    db.prepare('UPDATE players SET retired=1 WHERE id=?').run(removedReserve);
    const nextFixture = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
      home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase FROM scheduled_games
      WHERE slate=2 AND (home_team_id=? OR away_team_id=?)`,
      )
      .get(away.team.id, away.team.id)!;
    const directlyFrozen = freezeGame(
      db,
      new Map([[season.id, season]]),
      nextFixture as unknown as Parameters<typeof freezeGame>[2],
      2,
      'differentiation-v1',
    );
    const directClub =
      directlyFrozen.fixture.away.id === away.team.id
        ? directlyFrozen.fixture.away
        : directlyFrozen.fixture.home;
    expect(JSON.stringify(directClub)).not.toContain(removedReserve);
    expect(directClub.lineup.some(({ id }) => id === hot.id)).toBe(false);
    await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 2 },
      tuningOverride: 'differentiation-v1',
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const next = db
      .prepare(
        'SELECT id FROM scheduled_games WHERE slate=2 AND (home_team_id=? OR away_team_id=?)',
      )
      .get(away.team.id, away.team.id)!;
    const nextFrozen = JSON.parse(readStoredGame(db, String(next.id))!.inputs) as FrozenGame;
    const nextClub =
      nextFrozen.fixture.away.id === away.team.id
        ? nextFrozen.fixture.away
        : nextFrozen.fixture.home;
    expect(nextClub.lineup.some(({ id }) => id === hot.id)).toBe(false);
    expect(nextClub.available?.bench.some(({ id }) => id === hot.id)).toBe(false);
    expect(new Set(nextClub.lineup.map(({ id }) => id)).size).toBe(9);
    const nextInput =
      nextFrozen.analysis![nextFrozen.fixture.away.id === away.team.id ? 'away' : 'home'];
    expect(nextInput.subjects[hot.id].appearances).toBe(1);
    expect(nextInput.subjects[hot.id].modifiers[0].remainingInnings).toBeLessThan(27);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
