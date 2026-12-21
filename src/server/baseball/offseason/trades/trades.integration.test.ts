import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { fixture, complete, step } from '#server/baseball/offseason/market/tests/market-fixture';
import { inTransaction } from '#server/infrastructure/storage/database';
import { activeContract, committedSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { tradePolicy } from '#data/offseason/trade-policy';
import { readPublicTransactions } from '#server/baseball/offseason/public-read';
import { settleTrade, tradeClub, type TradeProposal } from './settlement.ts';
import { resolveNextWaiver, tradeWindows } from './waivers.ts';
import { captureTradeClub, tradeProposals } from './decisions.ts';
import { associatePlayer, assignContractedPlayer } from '#server/baseball/players/memberships';
import { placeOnInjuredList, readInjuredList } from '#server/baseball/league/workload/injured-list';
import { initializeLeague } from '#server/baseball/league/repository';
import { ensureFrontOfficePolicyRecord } from '#server/baseball/offseason/windows/repository';
import { compactMarketHistory } from '#server/baseball/offseason/market/retention';
import { freezePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';

function player(db: DatabaseSync, team: string, farm = false) {
  const row = db
    .prepare(
      `SELECT p.id,p.revision FROM players p JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id=? AND c.seasons>=2 AND p.role='batter' AND ${farm ? 'm.team_id<>c.team_id' : 'm.team_id=c.team_id AND m.slot>9'}
    ORDER BY p.id LIMIT 1`,
    )
    .get(team)!;
  if (!row) throw new Error('The fixture has no matching player.');
  return { id: String(row.id), revision: Number(row.revision) };
}

function proposal(
  db: DatabaseSync,
  season: string,
  farm = false,
  key = 'test-trade',
): TradeProposal {
  const a = player(db, 'north-1', farm),
    b = player(db, 'south-1');
  return {
    key,
    a: tradeClub(db, 'north-1', season)!,
    b: tradeClub(db, 'south-1', season)!,
    fromA: [a.id],
    fromB: [b.id],
    playerRevisions: { [a.id]: a.revision, [b.id]: b.revision },
    evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100 },
  };
}

it('transfers a farm assignment and guarantees atomically and keeps prior credits on retry', () => {
  using db = fixture();
  db.exec(
    "UPDATE player_contracts SET seasons=3 WHERE status='active' AND team_id IN ('north-1','south-1')",
  );
  const season = complete(db);
  // The clubs can have different participation clocks for the same league season.
  db.exec(`UPDATE club_season_ordinals SET ordinal=ordinal+6 WHERE team_id='south-1';
    UPDATE player_contracts SET start_club_season_ordinal=start_club_season_ordinal+6 WHERE team_id='south-1';
    UPDATE contract_season_credits SET club_season_ordinal=club_season_ordinal+6
      WHERE contract_id IN (SELECT id FROM player_contracts WHERE team_id='south-1');`);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const trade = proposal(db, season, true);
  db.prepare('UPDATE players SET public_known=0 WHERE id=?').run(trade.fromA[0]);
  const scoutingSeason = db
    .prepare(
      `SELECT s.id,s.league_id FROM player_memberships m
    JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
    JOIN seasons s ON s.league_id=d.league_id AND s.schedule_published=1
    WHERE m.player_id=? AND m.ended_at IS NULL ORDER BY s.number DESC LIMIT 1`,
    )
    .get(trade.fromA[0]);
  db.prepare(
    `INSERT OR REPLACE INTO scouting_evaluations(season_id,league_id,player_id,grade,games,model_version,public_report,private_evaluation)
    VALUES(?,?,?,'A',10,'test',?,'{}')`,
  ).run(
    scoutingSeason?.id ?? season,
    scoutingSeason?.league_id ?? 'continental',
    trade.fromA[0],
    JSON.stringify({
      total: { status: 'ready', percentile: 95 },
      batting: { status: 'unavailable' },
      fielding: { status: 'unavailable' },
      pitching: { status: 'unavailable' },
    }),
  );
  const prior = activeContract(db, trade.fromA[0])!;
  const incoming = activeContract(db, trade.fromB[0])!;
  const credits = db
    .prepare('SELECT * FROM contract_season_credits WHERE contract_id=?')
    .all(prior.id);
  expect(credits.length).toBeGreaterThan(0);
  // A completed season may still be waiting for its credit worker.
  db.prepare('DELETE FROM contract_season_credits WHERE contract_id=?').run(prior.id);
  const ordinal = signingOrdinal(db, 'north-1');
  const before = committedSalary(db, 'north-1', ordinal);
  expect(() =>
    inTransaction(db, () => {
      settleTrade(db, trade, 10);
      throw new Error('rollback');
    }),
  ).toThrow('rollback');
  expect(activeContract(db, trade.fromA[0])?.id).toBe(prior.id);
  expect(
    db.prepare('SELECT * FROM contract_season_credits WHERE contract_id=?').all(prior.id),
  ).toHaveLength(0);
  expect(db.prepare('SELECT 1 FROM club_trades').get()).toBeUndefined();
  expect(db.prepare("SELECT 1 FROM headlines WHERE kind='trade'").get()).toBeUndefined();
  inTransaction(db, () => expect(settleTrade(db, trade, 10)).toBe(true));
  const moved = activeContract(db, trade.fromA[0])!;
  expect(moved.teamId).toBe('south-1');
  expect(moved.startClubSeasonOrdinal).toBe(signingOrdinal(db, 'south-1'));
  expect(moved.startClubSeasonOrdinal).not.toBe(signingOrdinal(db, 'north-1'));
  expect(moved.seasons).toBe(prior.seasons - credits.length);
  expect(
    db.prepare('SELECT * FROM contract_season_credits WHERE contract_id=?').all(prior.id),
  ).toEqual(credits);
  expect(committedSalary(db, 'north-1', ordinal)).toBe(before - prior.salary + incoming.salary);
  expect(
    db.prepare('SELECT public_known FROM players WHERE id=?').get(trade.fromA[0])?.public_known,
  ).toBe(1);
  inTransaction(db, () => expect(settleTrade(db, trade, 11)).toBe(false));
  expect(() =>
    inTransaction(db, () =>
      settleTrade(db, { ...trade, evidence: { ...trade.evidence, gainA: 99 } }, 12),
    ),
  ).toThrow('key');
  const activity = readPublicTransactions(db, { playerId: trade.fromA[0] }).entries;
  expect(activity.filter((e) => e.kind === 'trade')).toHaveLength(1);
  expect(activity.find((e) => e.kind === 'trade')?.trade).toHaveLength(2);
  expect(db.prepare("SELECT count(*) AS n FROM headlines WHERE kind='trade'").get()?.n).toBe(1);
  const reverse: TradeProposal = {
    ...trade,
    key: 'reverse-trade',
    a: tradeClub(db, 'north-1', season)!,
    b: tradeClub(db, 'south-1', season)!,
    fromA: trade.fromB,
    fromB: trade.fromA,
    playerRevisions: Object.fromEntries(
      [...trade.fromA, ...trade.fromB].map((id) => [
        id,
        Number(db.prepare('SELECT revision FROM players WHERE id=?').get(id)!.revision),
      ]),
    ),
  };
  inTransaction(db, () => expect(settleTrade(db, reverse, 20)).toBe(true));
  expect(activeContract(db, trade.fromA[0])?.seasons).toBe(moved.seasons);
  expect(
    db.prepare('SELECT * FROM contract_season_credits WHERE contract_id=?').all(prior.id),
  ).toEqual(credits);
});

it.each(['claimed', 'released'] as const)('resolves a full-roster designation as %s', (outcome) => {
  using db = fixture();
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const trade = proposal(db, season);
  const extra = db
    .prepare(
      `SELECT p.id,p.revision FROM players p JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id='south-1' AND m.team_id=c.team_id AND p.role='batter' AND m.slot>9 AND p.id<>? ORDER BY p.id LIMIT 1`,
    )
    .get(trade.fromB[0])!;
  trade.fromB = [...trade.fromB, String(extra.id)];
  trade.playerRevisions = { ...trade.playerRevisions, [String(extra.id)]: Number(extra.revision) };
  inTransaction(db, () => settleTrade(db, trade, 10));
  const designation = db
    .prepare('SELECT * FROM player_designations WHERE resolved_at IS NULL')
    .get()!;
  expect(designation).toBeDefined();
  expect(
    db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(designation.player_id),
  ).toBeUndefined();
  expect(activeContract(db, String(designation.player_id))?.teamId).toBe('north-1');
  if (outcome === 'released')
    db.exec("UPDATE club_budgets SET closed_reason='test' WHERE team_id<>'north-1'");
  inTransaction(db, () => expect(resolveNextWaiver(db, tradeWindows(db, 20), 20)).toBe(true));
  const resolved = db.prepare('SELECT * FROM player_designations WHERE id=?').get(designation.id)!;
  expect(resolved.resolution).toBe(outcome);
  expect(
    readPublicTransactions(db, { playerId: String(designation.player_id) }).entries.some(
      (e) => e.kind === 'designation',
    ),
  ).toBe(true);
  if (outcome === 'released') {
    expect(activeContract(db, String(designation.player_id))).toBeUndefined();
    expect(
      db
        .prepare(
          'SELECT 1 FROM released_salary_obligations r JOIN player_contracts c ON c.id=r.contract_id WHERE c.player_id=?',
        )
        .get(designation.player_id),
    ).toBeDefined();
  } else expect(activeContract(db, String(designation.player_id))?.teamId).not.toBe('north-1');
  inTransaction(db, () => expect(resolveNextWaiver(db, tradeWindows(db, 20), 20)).toBe(false));
});

it('awards a waiver claim to the club with the greater healthy positional need', () => {
  using db = fixture();
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const trade = proposal(db, season);
  const extra = db
    .prepare(
      `SELECT p.id,p.revision FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id='south-1' AND m.team_id=c.team_id AND p.role='batter' AND m.slot>9
      AND p.id<>? ORDER BY p.id LIMIT 1`,
    )
    .get(trade.fromB[0])!;
  trade.fromB = [...trade.fromB, String(extra.id)];
  trade.playerRevisions = { ...trade.playerRevisions, [String(extra.id)]: Number(extra.revision) };
  inTransaction(db, () => settleTrade(db, trade, 10));
  const designation = db
    .prepare('SELECT * FROM player_designations WHERE resolved_at IS NULL')
    .get()!;
  const clubs = tradeWindows(db, 20)
    .filter((w) => !['north-1', 'south-1'].includes(w.teamId))
    .slice(0, 2);
  expect(clubs).toHaveLength(2);
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.position','C',
    '$.trainedPositions',json('["C"]'),'$.secondaryPositions',json('[]')) WHERE id=?`,
  ).run(designation.player_id);
  for (const club of clubs) {
    db.prepare(
      `UPDATE players SET player=json_set(player,
      '$.trainedPositions',json_array(json_extract(player,'$.position')),'$.secondaryPositions',json('[]'))
      WHERE id IN (SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL)`,
    ).run(club.teamId);
    const bench = db
      .prepare(
        `SELECT player_id FROM player_memberships
      WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot LIMIT 2`,
      )
      .all(club.teamId);
    db.prepare(
      `UPDATE players SET player=json_set(player,'$.position','C',
      '$.trainedPositions',json('["C"]')) WHERE id=?`,
    ).run(bench[0].player_id);
    associatePlayer(db, String(bench[1].player_id), null, undefined, 15);
    if (club === clubs[0]) placeOnInjuredList(db, String(bench[0].player_id), 5);
  }
  const windows = tradeWindows(db, 20).filter((w) =>
    ['north-1', ...clubs.map((c) => c.teamId)].includes(w.teamId),
  );
  inTransaction(db, () => expect(resolveNextWaiver(db, windows, 20)).toBe(true));
  expect(
    db.prepare('SELECT claim_team_id FROM player_designations WHERE id=?').get(designation.id)
      ?.claim_team_id,
  ).toBe(clubs[0].teamId);
});

it('uses a legal automatic farm vacancy before designating a player', () => {
  using db = fixture();
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const trade = proposal(db, season);
  const extra = db
    .prepare(
      `SELECT p.id,p.revision FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id='south-1' AND m.team_id=c.team_id AND p.role='batter' AND m.slot>9
      AND p.id<>? ORDER BY p.id LIMIT 1`,
    )
    .get(trade.fromB[0])!;
  trade.fromB = [...trade.fromB, String(extra.id)];
  trade.playerRevisions = { ...trade.playerRevisions, [String(extra.id)]: Number(extra.revision) };
  const farm = db
    .prepare(
      `SELECT m.player_id,c.team_id FROM player_memberships m
    JOIN player_contracts c ON c.player_id=m.player_id AND c.status='active'
    WHERE c.team_id='north-1' AND m.team_id<>c.team_id AND m.role='batter'
      AND m.slot>9 AND m.ended_at IS NULL ORDER BY m.slot DESC LIMIT 1`,
    )
    .get()!;
  inTransaction(db, () => {
    assignContractedPlayer(db, String(farm.player_id), null, undefined, String(farm.team_id), 9);
    trade.a = tradeClub(db, 'north-1', season)!;
    settleTrade(db, trade, 10);
  });
  const move = db.prepare('SELECT * FROM trade_roster_moves WHERE trade_id=?').get(trade.key)!;
  expect(move).toBeDefined();
  expect(
    readPublicTransactions(db, { playerId: String(move.player_id) }).entries.some(
      (e) => e.kind === 'assignment',
    ),
  ).toBe(true);
  expect(
    db.prepare('SELECT 1 FROM player_designations WHERE trade_id=?').get(trade.key),
  ).toBeUndefined();
});

it('counts a two-way player once when transferring the primary roster role', () => {
  using db = fixture();
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const pitchers = db.prepare(`SELECT p.id,p.revision FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id=? AND m.team_id=c.team_id AND p.role='pitcher' AND m.slot>5
    ORDER BY m.slot DESC LIMIT 1`);
  const a = pitchers.get('north-1')!,
    b = pitchers.get('south-1')!;
  db.prepare(`UPDATE players SET player=json_set(player,'$.twoWay',json(?)) WHERE id=?`).run(
    JSON.stringify({
      role: 'batter',
      position: 'C',
      bats: 'right',
      penaltyScale: 1,
      battingProfile: { contact: 1, power: 1, discipline: 1 },
    }),
    a.id,
  );
  placeOnInjuredList(db, String(a.id), 5);
  const history = [{ id: 'prior-outing', at: null, pitches: 70, started: true }];
  db.prepare(
    `INSERT INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,?,0,?)
    ON CONFLICT(player_id) DO UPDATE SET club_id=excluded.club_id,after_completed=0,history=excluded.history`,
  ).run(a.id, 'north-1', JSON.stringify(history));
  const trade: TradeProposal = {
    key: 'two-way',
    a: tradeClub(db, 'north-1', season)!,
    b: tradeClub(db, 'south-1', season)!,
    fromA: [String(a.id)],
    fromB: [String(b.id)],
    playerRevisions: { [String(a.id)]: Number(a.revision), [String(b.id)]: Number(b.revision) },
    evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100 },
  };
  inTransaction(db, () => settleTrade(db, trade, 10));
  expect(
    db
      .prepare("SELECT count(*) AS n FROM player_contracts WHERE player_id=? AND status='active'")
      .get(a.id)?.n,
  ).toBe(1);
  expect(
    db
      .prepare(
        'SELECT count(*) AS n FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
      )
      .get(a.id)?.n,
  ).toBe(1);
  expect(readInjuredList(db, 'south-1').find(({ id }) => id === a.id)?.gamesRemaining).toBe(5);
  const carry = db
    .prepare('SELECT club_id,history FROM player_workload_carry WHERE player_id=?')
    .get(a.id)!;
  expect(carry.club_id).toBe('south-1');
  expect(JSON.parse(String(carry.history))).toEqual(history);
});

it('rejects stale and closed windows without transferring any contract', () => {
  using db = fixture();
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  const trade = proposal(db, season);
  const prior = activeContract(db, trade.fromA[0])!.id;
  db.prepare('UPDATE players SET revision=revision+1 WHERE id=?').run(trade.fromA[0]);
  expect(() => inTransaction(db, () => settleTrade(db, trade, 10))).toThrow('changed');
  expect(activeContract(db, trade.fromA[0])?.id).toBe(prior);
  db.exec('UPDATE offseason_windows SET paused=1');
  expect(() => inTransaction(db, () => settleTrade(db, trade, 10))).toThrow('window');
});

it('does not create value by exchanging equivalent players at equally covered positions', () => {
  using db = fixture();
  const season = complete(db);
  const [a, b] = inTransaction(db, () => [
    captureTradeClub(db, 'north-1', season)!,
    captureTradeClub(db, 'south-1', season)!,
  ]);
  const player = a.candidates[0];
  const twin = {
    ...player,
    id: 'equivalent',
    snapshot: { ...player.snapshot, playerId: 'equivalent' },
  };
  const roster = [
    { id: player.id, role: player.role, slot: player.slot, profile: player.snapshot.projected },
  ];
  const left = { ...a, candidates: [player], roster };
  const right = {
    ...a,
    guard: b.guard,
    candidates: [twin],
    roster: [{ ...roster[0], id: twin.id }],
  };
  expect(tradeProposals(left, right).proposals).toHaveLength(0);
});

it('rejects cross-class trades, stale front-office policies and insufficient gains', () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  const season = complete(db),
    other = complete(db, 'coastal');
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec("UPDATE seasons SET classification='earth' WHERE id='coastal-1'");
  const trade = proposal(db, season);
  const otherTeam = String(
    db
      .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 1')
      .get(other)!.team_id,
  );
  expect(() =>
    inTransaction(db, () => settleTrade(db, { ...trade, b: tradeClub(db, otherTeam, other)! }, 10)),
  ).toThrow('league class');
  expect(() =>
    inTransaction(db, () =>
      settleTrade(db, { ...trade, evidence: { ...trade.evidence, gainA: 0 } }, 10),
    ),
  ).toThrow('improve');
  ensureFrontOfficePolicyRecord(db, 'north-1');
  db.exec("UPDATE club_front_office_policies SET revision=revision+1 WHERE team_id='north-1'");
  expect(() => inTransaction(db, () => settleTrade(db, trade, 10))).toThrow('changed');
  expect(db.prepare('SELECT 1 FROM club_trades').get()).toBeUndefined();
});

it('rolls back unaffordable transfers and defers trades involving a live game', () => {
  using db = fixture();
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  const trade = proposal(db, season, true);
  const prior = activeContract(db, trade.fromA[0])!.id;
  db.exec("UPDATE club_budgets SET closed_reason='closed' WHERE team_id='south-1'");
  expect(() => inTransaction(db, () => settleTrade(db, trade, 10))).toThrow('accepting contracts');
  expect(activeContract(db, trade.fromA[0])?.id).toBe(prior);
  expect(db.prepare('SELECT 1 FROM club_trades').get()).toBeUndefined();
  db.exec("UPDATE club_budgets SET closed_reason=NULL WHERE team_id='south-1'");
  const game = db
    .prepare(
      `SELECT id FROM scheduled_games
    WHERE home_team_id='north-1' OR away_team_id='north-1' LIMIT 1`,
    )
    .get()!;
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(game.id);
  expect(() => inTransaction(db, () => settleTrade(db, trade, 10))).toThrow('frozen games');
  expect(activeContract(db, trade.fromA[0])?.id).toBe(prior);
});

it('runs one bounded trade round before the normal market tick and resumes without repeating it', () => {
  using db = fixture();
  const season = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE offseason_clock SET next_due=0,paused=0');
  // Give alternating clubs surplus catchers and shortstops to create complementary needs.
  const clubs = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(season);
  const reference = db
    .prepare("SELECT player FROM players WHERE role='batter' ORDER BY id LIMIT 1")
    .get()!;
  const profile = JSON.parse(String(reference.player));
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.battingProfile',json(?),'$.fieldingProfile',json(?),'$.traits',json(?))
    WHERE role='batter'`,
  ).run(
    JSON.stringify(profile.battingProfile),
    JSON.stringify(profile.fieldingProfile),
    JSON.stringify(profile.traits),
  );
  db.exec(
    "UPDATE player_readiness SET readiness=0,potential=0,peak=0; UPDATE player_contracts SET salary=5,seasons=3 WHERE status='active'",
  );
  for (const [index, club] of clubs.entries()) {
    const position = index % 2 ? 'C' : 'SS';
    db.prepare(
      `UPDATE players SET player=json_set(player,'$.position',?,'$.trainedPositions',json(?),'$.secondaryPositions',json('[]'))
      WHERE id IN (SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL)`,
    ).run(position, JSON.stringify([position]), club.team_id);
  }
  db.exec('UPDATE club_season_allocations SET annual_budget=10000');
  step(db, 10);
  const receipt = db.prepare('SELECT * FROM trade_rounds WHERE season_id=?').get(season)!;
  expect(JSON.parse(String(receipt.evidence)).policy).toBe('offseason-trades-v1');
  expect(
    db.prepare('SELECT count(*) AS n FROM club_trades').get()?.n,
    String(receipt.evidence),
  ).toBeGreaterThan(0);
  const snapshots = db
    .prepare("SELECT * FROM offseason_player_snapshots WHERE operation_key LIKE 'trade/%'")
    .all();
  expect(snapshots.length).toBeGreaterThan(0);
  const legacy = snapshots[0];
  db.prepare(
    `INSERT INTO offseason_player_snapshots(operation_key,player_id,team_id,snapshot)
    VALUES('legacy/orphan',?,?,json_set(?,'$.operationKey','legacy/orphan'))`,
  ).run(legacy.player_id, legacy.team_id, legacy.snapshot);
  for (let batch = 0; batch < 100; batch++)
    if (!inTransaction(db, () => compactMarketHistory(db))) break;
  expect(
    db
      .prepare(
        "SELECT json_extract(snapshot,'$.version') AS version FROM offseason_player_snapshots WHERE operation_key=? AND player_id=?",
      )
      .get(legacy.operation_key, legacy.player_id)?.version,
  ).toBe(2);
  expect(
    db
      .prepare(
        "SELECT json_extract(snapshot,'$.version') AS version FROM offseason_player_snapshots WHERE operation_key='legacy/orphan'",
      )
      .get()?.version,
  ).toBe(1);
  expect(() =>
    freezePlayerSnapshot(
      db,
      String(legacy.operation_key),
      String(legacy.player_id),
      String(legacy.team_id),
    ),
  ).toThrow('archived');
  step(db, 30000);
  expect(db.prepare('SELECT * FROM trade_rounds WHERE season_id=?').get(season)).toEqual(receipt);
  expect(db.prepare('SELECT active_tick FROM offseason_clock').get()?.active_tick).not.toBeNull();
});

it.each(['constant', 'monthly', 'real-time'])(
  'keeps an unavailable league out of the %s trade and market round',
  (mode) => {
    using db = fixture();
    initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
    const season = complete(db);
    const paused = complete(db, 'coastal');
    db.prepare('UPDATE seasons SET scheduling_mode=? WHERE id IN (?,?)').run(mode, season, paused);
    db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
    if (mode === 'monthly')
      db.prepare('UPDATE offseason_windows SET next_due=100000 WHERE season_id=?').run(paused);
    else db.prepare('UPDATE offseason_windows SET paused=1 WHERE season_id=?').run(paused);
    db.exec('UPDATE offseason_clock SET next_due=0,paused=0');
    step(db, 10);
    expect(db.prepare('SELECT 1 FROM trade_rounds WHERE season_id=?').get(season)).toBeDefined();
    expect(db.prepare('SELECT 1 FROM trade_rounds WHERE season_id=?').get(paused)).toBeUndefined();
    expect(
      db.prepare('SELECT 1 FROM offseason_tick_windows WHERE season_id=?').get(paused),
    ).toBeUndefined();
  },
);
