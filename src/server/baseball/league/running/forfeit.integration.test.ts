import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from './slate-runner.ts';
import { readInjuredList, placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import { readRecords } from '#server/baseball/league/stats/stats-repository';
import { readGameUpdate } from '#server/baseball/league/history/game-checkpoints';
import { readSlate } from '#server/baseball/league/scheduling/schedule-repository';

it('persists a pregame forfeit once and credits only the decision and injury clock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseball-forfeit-'));
  try {
    using db = openLeagueDatabase(dir);
    initializeLeague(db, { seed: 19, preset: 'short' });
    const game = db
      .prepare(
        'SELECT id,away_team_id AS away,home_team_id AS home FROM scheduled_games WHERE slate=1 ORDER BY id LIMIT 1',
      )
      .get()!;
    const losingClub = String(game.away);
    const winner = String(game.home);
    const players = db
      .prepare('SELECT id FROM club_roster WHERE team_id=? ORDER BY id')
      .all(losingClub);
    for (const { id } of players.slice(0, 18)) placeOnInjuredList(db, String(id), 1);
    const play = () =>
      fastForwardLeague(db, join(dir, 'world.sqlite'), {
        leagueId: 'continental',
        limit: { kind: 'through-slate', slate: 1 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    expect(await play()).toBe(5);
    expect(await play()).toBe(0);
    expect(readInjuredList(db, losingClub)).toEqual([]);
    expect(readGameUpdate(db, String(game.id), 0)).toMatchObject({
      cursor: 0,
      events: [],
      snapshot: {
        status: 'final',
        result: {
          forfeit: { losingSide: 'away', stage: 'pregame', countsStats: false },
          away: { runs: 0 },
          home: { runs: 0 },
        },
      },
    });
    const score = readSlate(db, 'continental-1', 1)?.games.find(({ id }) => id === game.id)?.status;
    expect(score).toMatchObject({ forfeitingSide: 'away', away: { runs: 0 }, home: { runs: 9 } });
    const records = readRecords(db, 'continental-1');
    const original = db
      .prepare(
        'SELECT teamId,wins,losses,runsFor,runsAgainst FROM regular_team_records WHERE seasonId=?',
      )
      .all('continental-1');
    expect([...records.values()]).toEqual(expect.arrayContaining(original));
    expect(records.size).toBe(original.length);
    expect(records.get(losingClub)).toMatchObject({
      wins: 0,
      losses: 1,
      runsFor: 0,
      runsAgainst: 0,
    });
    expect(records.get(winner)).toMatchObject({ wins: 1, losses: 0, runsFor: 0, runsAgainst: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
