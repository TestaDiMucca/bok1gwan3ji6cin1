import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readClock } from '#server/baseball/league/clock-repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, initializeInterleague, readDivisions } from '#server/baseball/league/repository';
import {
  managedLeague,
  previewDraft,
  publishDraft,
  pairingIssue,
  readDraft,
  saveDraft,
} from './leagues/drafts.ts';
import { managedTeam } from './leagues/clubs.ts';
import { applyClosureWrite, readClosure } from './closures.ts';
import { seasonGameCount } from '#server/baseball/league/scheduling/season-game-count';
import { readClubClosureAudit } from '#server/baseball/offseason/finance/maintenance';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { backUpDatabase } from '#server/infrastructure/storage/world/world-backup';
import { DatabaseSync } from 'node:sqlite';

function champion(db: ReturnType<typeof openLeagueDatabase>, season: string, team: string) {
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    season,
    '[]',
    team,
  );
}

it('cancels before the boundary and closes a club once while preserving its history', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const schedule = () =>
    inTransaction(db, () =>
      applyClosureWrite(db, {
        kind: 'schedule',
        target: 'team',
        id: 'north-1',
        revision: managedTeam(db, 'north-1').revision,
        now: 1,
      }),
    );
  schedule();
  const first = readClosure(db, 'team', 'north-1')!;
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 2 }));
  expect(readClosure(db, 'team', 'north-1')?.state).toBe('pending');
  inTransaction(db, () =>
    applyClosureWrite(db, { kind: 'cancel', id: first.id, revision: first.revision }),
  );
  expect(readClosure(db, 'team', 'north-1')).toBeUndefined();
  schedule();
  const games = db
    .prepare("SELECT count(*) AS n FROM scheduled_games WHERE season_id='continental-1'")
    .get()!.n;
  const farm = 'farm:north-1';
  const hidden = String(
    db
      .prepare(
        'SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL LIMIT 1',
      )
      .get(farm)!.player_id,
  );
  const publicPlayer = String(
    db
      .prepare(
        'SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL AND player_id<>? LIMIT 1',
      )
      .get(farm, hidden)!.player_id,
  );
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(publicPlayer);
  champion(db, 'continental-1', 'north-2');
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 3 }));
  expect(readClosure(db, 'team', 'north-1')?.state).toBe('committed');
  expect(db.prepare('SELECT public_known FROM players WHERE id=?').get(hidden)?.public_known).toBe(
    0,
  );
  expect(
    db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(hidden),
  ).toBeUndefined();
  expect(
    db.prepare('SELECT public_known FROM players WHERE id=?').get(publicPlayer)?.public_known,
  ).toBe(1);
  expect(
    db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(publicPlayer),
  ).toBeUndefined();
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_contracts WHERE team_id='north-1' AND status='active'",
      )
      .get()?.n,
  ).toBe(0);
  expect(
    db.prepare("SELECT count(*) AS n FROM scheduled_games WHERE season_id='continental-1'").get()
      ?.n,
  ).toBe(games);
  expect(
    readDivisions(db, 'continental', 'continental-1')
      .flatMap((d) => d.teams)
      .some((t) => t.id === 'north-1'),
  ).toBe(true);
  const ledger = db
    .prepare("SELECT count(*) AS n FROM contract_closures WHERE team_id='north-1'")
    .get()!.n;
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 4 }));
  expect(
    db.prepare("SELECT count(*) AS n FROM contract_closures WHERE team_id='north-1'").get()?.n,
  ).toBe(ledger);
  expect(db.prepare("SELECT count(*) AS n FROM headlines WHERE kind='closure'").get()?.n).toBe(1);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('separates the next drafts after a partner closes without changing shared games', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full', mode: 'constant' });
  const shared = db
    .prepare('SELECT count(*) AS n FROM scheduled_games WHERE away_season_id IS NOT NULL')
    .get()!.n;
  const league = managedLeague(db, 'coastal');
  inTransaction(db, () =>
    applyClosureWrite(db, {
      kind: 'schedule',
      target: 'league',
      id: league.id,
      revision: league.revision,
      now: 1,
    }),
  );
  const winner = String(
    db.prepare("SELECT team_id FROM season_clubs WHERE season_id='coastal-1' LIMIT 1").get()!
      .team_id,
  );
  champion(db, 'coastal-1', winner);
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 2 }));
  expect(managedLeague(db, 'coastal').archived).toBe(true);
  expect(readDraft(db, 'continental').draft.partner).toBe('');
  expect(readDraft(db, 'coastal').draft.partner).toBe('');
  expect(
    db.prepare('SELECT count(*) AS n FROM scheduled_games WHERE away_season_id IS NOT NULL').get()
      ?.n,
  ).toBe(shared);
  expect(
    db.prepare("SELECT partner_season_id FROM seasons WHERE id='continental-1'").get()
      ?.partner_season_id,
  ).toBe('coastal-1');
  expect(previewDraft(db, 'continental').games).toBeGreaterThan(0);
  champion(db, 'continental-1', 'north-1');
  publishDraft(db, 'continental', readDraft(db, 'continental').revision, null);
  expect(
    db.prepare("SELECT partner_season_id FROM seasons WHERE id='continental-2'").get()
      ?.partner_season_id,
  ).toBeNull();
});

it('offers standalone scheduling for incompatible drafts and clears the reciprocal link on save', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 84, preset: 'full', mode: 'constant' });
  const current = readDraft(db, 'continental');
  const changed = saveDraft(db, 'continental', {
    revision: current.revision,
    draft: {
      ...current.draft,
      divisions: current.draft.divisions.map((division, index) =>
        index === 0 ? { ...division, teams: division.teams.slice(1) } : division,
      ),
    },
  });
  expect(pairingIssue(db, 'continental')).toMatch('incompatible');
  expect(() => previewDraft(db, 'continental')).toThrow('standalone');
  saveDraft(db, 'continental', {
    revision: changed.revision,
    draft: { ...changed.draft, partner: '' },
  });
  expect(readDraft(db, 'coastal').draft.partner).toBe('');
  expect(pairingIssue(db, 'continental')).toBeNull();
  expect(previewDraft(db, 'continental').games).toBeGreaterThan(0);
});

it('previews and publishes an odd multi-division standalone season', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const { draft, revision } = readDraft(db, 'continental');
  const saved = saveDraft(db, 'continental', {
    revision,
    draft: {
      ...draft,
      divisions: draft.divisions.map((d, i) => (i === 0 ? { ...d, teams: d.teams.slice(1) } : d)),
    },
  });
  const preview = previewDraft(db, 'continental');
  expect(preview.byeCalendar).toEqual({ gamesPerClub: 168, extraSlates: 27 });
  expect(preview.slates).toBe(189);
  champion(db, 'continental-1', 'north-2');
  publishDraft(db, 'continental', saved.revision, null);
  expect(seasonGameCount(db, 'continental-2', 'full')).toBe(168);
  expect(
    db.prepare("SELECT count(*) AS n FROM scheduled_games WHERE season_id='continental-2'").get()
      ?.n,
  ).toBe(756);
});

it.each(['constant', 'monthly', 'real-time'] as const)('publishes an odd %s calendar', (mode) => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 82, preset: 'short' });
  const { draft, revision } = readDraft(db, 'continental');
  const saved = saveDraft(db, 'continental', {
    revision,
    draft: {
      ...draft,
      mode,
      openingDate: mode === 'real-time' ? '2027-04-01' : '',
      divisions: draft.divisions.map((d, i) => (i === 0 ? { ...d, teams: d.teams.slice(1) } : d)),
    },
  });
  const now = Date.parse('2026-12-16T12:00:00Z');
  const preview = previewDraft(db, 'continental', now);
  champion(db, 'continental-1', 'north-2');
  publishDraft(db, 'continental', saved.revision, null, now);
  const fixtures = db
    .prepare(
      `SELECT slate,scheduled_at FROM scheduled_games
    WHERE season_id='continental-2' ORDER BY slate,slot`,
    )
    .all();
  expect(fixtures.at(-1)?.slate).toBe(preview.slates);
  expect(
    fixtures.every((game) =>
      mode === 'constant' ? game.scheduled_at === null : typeof game.scheduled_at === 'number',
    ),
  ).toBe(true);
  if (mode !== 'constant')
    expect(Number(fixtures.at(-1)?.scheduled_at)).toBeGreaterThan(Number(fixtures[0].scheduled_at));
});

it('rolls back closure writes and resumes safely after the writer restarts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'season-closure-'));
  let writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 83, preset: 'short' });
    await writer.write([
      {
        closure: {
          kind: 'schedule',
          target: 'team',
          id: 'north-1',
          revision: managedTeam(db, 'north-1').revision,
          now: 1,
        },
      },
    ]);
    await writer.write([
      {
        sql: "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-2')",
        values: [],
      },
    ]);
    await expect(
      writer.write([
        { closure: { kind: 'process', now: 2 } },
        { sql: 'INSERT INTO missing_closure_test_table VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow('missing_closure_test_table');
    expect(readClosure(db, 'team', 'north-1')?.state).toBe('pending');
    expect(
      db.prepare("SELECT 1 FROM contract_closures WHERE team_id='north-1'").get(),
    ).toBeUndefined();
    await writer.write([{ closure: { kind: 'process', now: 3 } }]);
    await writer.close();
    writer = createWriteQueue(join(directory, 'world.sqlite'));
    await writer.write([{ closure: { kind: 'process', now: 4 } }]);
    expect(readClosure(db, 'team', 'north-1')?.state).toBe('committed');
    expect(
      db.prepare("SELECT count(*) AS n FROM contract_closures WHERE team_id='north-1'").get()?.n,
    ).toBe(1);
    expect(db.prepare("SELECT count(*) AS n FROM headlines WHERE kind='closure'").get()?.n).toBe(1);
    const audit = readClubClosureAudit(db, 'north-1')!;
    expect(audit.ledger).toMatchObject({
      budget: { team_id: 'north-1', closed_reason: expect.any(String) },
      contracts: expect.any(Array),
      transactions: expect.any(Array),
    });
    expect((audit.ledger as { contracts: unknown[] }).contracts.length).toBeGreaterThan(0);
    const backup = await backUpDatabase(db, directory);
    using restored = new DatabaseSync(backup, { readOnly: true });
    expect(readClubClosureAudit(restored, 'north-1')).toEqual(audit);
    resetCurrentSeasons(db, 5);
    const resetAudit = readClubClosureAudit(db, 'north-1')!;
    expect(resetAudit).toMatchObject({
      reason: audit.reason,
      closedAt: audit.closedAt,
      ledger: {
        budget: (audit.ledger as { budget: unknown }).budget,
        contracts: (audit.ledger as { contracts: unknown }).contracts,
        obligations: expect.any(Array),
        transactions: (audit.ledger as { transactions: unknown }).transactions,
        credits: [],
      },
    });
  } finally {
    await writer.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('resumes an odd calendar without creating a result or game credit for the bye', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'odd-calendar-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    const current = readDraft(db, 'continental');
    const saved = saveDraft(db, 'continental', {
      revision: current.revision,
      draft: {
        ...current.draft,
        divisions: current.draft.divisions.map((d, i) =>
          i === 0 ? { ...d, teams: d.teams.slice(1) } : d,
        ),
      },
    });
    champion(db, 'continental-1', 'north-2');
    publishDraft(db, 'continental', saved.revision, null);
    const bye = String(
      db
        .prepare(
          `SELECT team_id FROM season_clubs WHERE season_id='continental-2'
      AND team_id NOT IN (SELECT home_team_id FROM scheduled_games WHERE season_id='continental-2' AND slate=1
      UNION SELECT away_team_id FROM scheduled_games WHERE season_id='continental-2' AND slate=1)`,
        )
        .get()!.team_id,
    );
    const advance = (slate: number) =>
      fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: 'continental',
        limit: { kind: 'through-slate', slate },
        signal: new AbortController().signal,
        slatePauseMs: 0,
        transformFrozenGame: (game) => ({
          ...game,
          pregameForfeit: { losingSide: 'away', inning: 1, stage: 'pregame', countsStats: false },
        }),
      });
    expect(await advance(1)).toBe(4);
    expect(readClock(db, 'continental-2')?.slate).toBe(2);
    expect(
      db
        .prepare(
          `SELECT count(*) AS n FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
      WHERE g.season_id='continental-2' AND (g.home_team_id=? OR g.away_team_id=?)`,
        )
        .get(bye, bye)?.n,
    ).toBe(0);
    expect(await advance(1)).toBe(0);
    expect(await advance(2)).toBe(4);
    expect(readClock(db, 'continental-2')?.slate).toBe(3);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
