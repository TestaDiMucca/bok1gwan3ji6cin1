import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { advanceTrades } from './round.ts';
import { captureTradeClub, tradeProposals } from './decisions.ts';
import * as settlement from './settlement.ts';

vi.mock('./decisions.ts', () => ({
  captureTradeClub: vi.fn((_db: unknown, teamId: string, seasonId: string) => ({
    teamId,
    seasonId,
  })),
  tradeProposals: vi.fn(() => ({ proposals: [], evaluated: 1, rejected: 0 })),
}));
vi.mock('./waivers.ts', async (original) => ({
  ...(await original<typeof import('./waivers.ts')>()),
  resolveNextWaiver: () => false,
}));

function seedWindows(db: DatabaseSync, count: number) {
  db.exec(`
      CREATE TABLE offseason_clock(id INTEGER,paused INTEGER,next_due INTEGER);
      INSERT INTO offseason_clock VALUES(1,0,0);
      CREATE TABLE leagues(id TEXT,competition_kind TEXT,archived INTEGER);
      CREATE TABLE seasons(id TEXT,league_id TEXT,number INTEGER,schedule_published INTEGER,classification TEXT);
      CREATE TABLE season_clubs(season_id TEXT,team_id TEXT);
      CREATE TABLE offseason_windows(season_id TEXT,phase TEXT,round INTEGER,force_round INTEGER,paused INTEGER,next_due INTEGER,seed INTEGER);
      CREATE TABLE trade_rounds(season_id TEXT PRIMARY KEY,tick_key TEXT,completed_at INTEGER,evidence TEXT);
      CREATE TABLE trade_round_unavailable(season_id TEXT,team_id TEXT,PRIMARY KEY(season_id,team_id));
      CREATE TABLE club_farm_links(parent_team_id TEXT,farm_team_id TEXT,kind TEXT,active INTEGER);
    `);
  const league = db.prepare("INSERT INTO leagues VALUES(?,'ordinary',0)");
  const season = db.prepare("INSERT INTO seasons VALUES(?,?,1,1,'sun')");
  const club = db.prepare('INSERT INTO season_clubs VALUES(?,?)');
  const window = db.prepare("INSERT INTO offseason_windows VALUES(?,'market',0,0,0,0,1)");
  for (let i = 0; i < count; i++) {
    const id = String(i).padStart(3, '0');
    league.run(id);
    season.run(id, id);
    club.run(id, 'team-' + id);
    window.run(id);
  }
}

it('gives simultaneous seasons a trade opportunity across a restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'trade-fairness-'));
  const filename = join(directory, 'world.sqlite');
  let db = new DatabaseSync(filename);
  try {
    seedWindows(db, 80);
    expect(inTransaction(db, () => advanceTrades(db, 1))).toBe(true);
    const first = db.prepare('SELECT season_id,evidence FROM trade_rounds').all();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(80);
    expect(first.every((row) => JSON.parse(String(row.evidence)).pairs > 0)).toBe(true);
    const calls = vi.mocked(captureTradeClub).mock.calls.length;
    db.close();
    db = new DatabaseSync(filename);
    expect(inTransaction(db, () => advanceTrades(db, 2))).toBe(false);
    const all = db.prepare('SELECT season_id,evidence FROM trade_rounds').all();
    expect(all).toHaveLength(80);
    expect(all.every((row) => JSON.parse(String(row.evidence)).pairs > 0)).toBe(true);
    expect(vi.mocked(captureTradeClub).mock.calls.length).toBeGreaterThan(calls);
    expect(inTransaction(db, () => advanceTrades(db, 3))).toBe(false);
    expect(db.prepare('SELECT * FROM trade_rounds').all()).toHaveLength(80);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('persists unavailable clubs so failed captures cannot stall a round', () => {
  using db = new DatabaseSync(':memory:');
  seedWindows(db, 160);
  vi.mocked(captureTradeClub).mockReturnValue(undefined);
  try {
    let turns = 0;
    while (inTransaction(db, () => advanceTrades(db, ++turns))) {
      expect(turns).toBeLessThan(20);
    }
    expect(db.prepare('SELECT count(*) AS n FROM trade_rounds').get()?.n).toBe(160);
    expect(
      db.prepare('SELECT count(*) AS n FROM trade_round_unavailable').get()?.n,
    ).toBeGreaterThan(32);
  } finally {
    vi.mocked(captureTradeClub).mockReset();
  }
});

it('finds compatible clubs across intervening classifications', () => {
  using db = new DatabaseSync(':memory:');
  seedWindows(db, 12);
  db.exec("UPDATE seasons SET classification='moon' WHERE id NOT IN ('000','011')");
  inTransaction(db, () => advanceTrades(db, 1));
  const evidence = db
    .prepare("SELECT evidence FROM trade_rounds WHERE season_id IN ('000','011')")
    .all();
  expect(evidence).toHaveLength(2);
  expect(evidence.every((row) => JSON.parse(String(row.evidence)).pairs > 0)).toBe(true);
});

it('keeps used clubs protected when another season pauses between turns', () => {
  using db = new DatabaseSync(':memory:');
  seedWindows(db, 80);
  const settle = vi.spyOn(settlement, 'settleTrade').mockReturnValue(true);
  vi.mocked(tradeProposals).mockReturnValue({
    proposals: [{} as settlement.TradeProposal],
    bestRejected: undefined,
    evaluated: 1,
    rejected: 0,
  });
  try {
    expect(inTransaction(db, () => advanceTrades(db, 1))).toBe(true);
    const receipts = db.prepare('SELECT season_id,evidence FROM trade_rounds').all();
    const used = new Set(
      receipts.flatMap((row) => JSON.parse(String(row.evidence)).usedTeams as string[]),
    );
    expect(used.size).toBeGreaterThan(0);
    const paused = String(receipts[0].season_id);
    db.prepare('UPDATE offseason_windows SET paused=1 WHERE season_id=?').run(paused);
    vi.mocked(captureTradeClub).mockClear();
    inTransaction(db, () => advanceTrades(db, 2));
    expect(vi.mocked(captureTradeClub).mock.calls.every(([, team]) => !used.has(team))).toBe(true);
  } finally {
    settle.mockRestore();
    vi.mocked(tradeProposals).mockReset();
  }
});

it('rebuilds neighbors after failed captures before completing a season', () => {
  using db = new DatabaseSync(':memory:');
  seedWindows(db, 12);
  const completed = db.prepare("INSERT INTO trade_rounds VALUES(?,?,0,'{}')");
  for (let i = 0; i < 12; i++) {
    const season = String(i).padStart(3, '0');
    if (season !== '004') completed.run(season, 'offseason/' + season);
    if (i < 4)
      db.prepare('INSERT INTO trade_round_unavailable VALUES(?,?)').run(season, 'team-' + season);
  }
  const capture = vi.mocked(captureTradeClub);
  const original = capture.getMockImplementation()!;
  capture.mockImplementation((...args) => {
    const index = Number(args[2]);
    return index >= 5 && index <= 8 ? undefined : original(...args);
  });
  try {
    expect(inTransaction(db, () => advanceTrades(db, 1))).toBe(true);
    expect(db.prepare("SELECT 1 FROM trade_rounds WHERE season_id='004'").get()).toBeUndefined();
    expect(inTransaction(db, () => advanceTrades(db, 2))).toBe(false);
    const evidence = db.prepare("SELECT evidence FROM trade_rounds WHERE season_id='004'").get()!;
    expect(JSON.parse(String(evidence.evidence)).pairs).toBeGreaterThan(0);
  } finally {
    capture.mockReset();
  }
});
