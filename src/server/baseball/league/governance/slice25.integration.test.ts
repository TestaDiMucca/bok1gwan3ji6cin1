import { expect, it } from 'vitest';
import { complete, fixture } from '#server/baseball/offseason/market/tests/market-fixture';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  assertPlayerEligible,
  setPlayerEcosystems,
  validateLeagueEcosystem,
} from '#server/baseball/players/ecosystems';
import { ensurePresident, readGovernance, saveGovernance } from './profiles.ts';
import { evaluatePresident } from './proposals.ts';
import { decideProposal } from './decision-store.ts';
import { initializeLeague, initializeInterleague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { seedCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { freezeSeasonFunding } from '#server/baseball/offseason/finance/funding';
import { frontOfficePolicyRecord } from '#server/baseball/offseason/windows/repository';
import { closeFundingDecisions } from './proposals.ts';
import { managedLeague } from '#server/application/management/leagues/drafts';
import { saveManagedLeague } from '#server/application/management/leagues/clubs';
import { publishDraft, readDraft, saveDraft } from '#server/application/management/leagues/drafts';
import { approvedSponsorship } from './decision-store.ts';
import { replaceProposal } from './replacements.ts';
import { reserveSponsorships } from '#server/world/city-economy/sponsorships';
import { initializeCityEconomy } from '#server/world/city-economy/businesses';
import { createStatsReader } from '#server/baseball/statistics/reader';
import { parseStatsQuery } from '#server/baseball/statistics/query';
import { recordScope } from '#server/baseball/records/scope';
import { saveCandidates, readRecordLeaders } from '#server/baseball/records/store';
import {
  replaceAutomaticFarmWithAffiliate,
  removeExplicitFarmAffiliate,
} from '#server/baseball/farms/provisioning/default-farms';
import { readCurrentSeasons } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { checkpointWrites, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import type { GameEvent, TeamBoxScore } from '#models/game-result';
import { settleTrade, tradeClub } from '#server/baseball/offseason/trades/settlement';
import { tradePolicy } from '#data/offseason/trade-policy';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('keeps player identity and enforces destination eligibility on assignments', () => {
  using db = fixture();
  initializeLeague(db, { seed: 71, preset: 'short', league: 'coastal' });
  const player = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL LIMIT 1",
      )
      .get()!.player_id,
  );
  expect(() => validateLeagueEcosystem(db, 'coastal', 'women')).toThrow();
  expect(() => setPlayerEcosystems(db, player, ['women'])).toThrow();
  setPlayerEcosystems(db, player, ['men', 'women']);
  expect(db.prepare('SELECT count(*) AS n FROM players WHERE id=?').get(player)?.n).toBe(1);
  db.exec("UPDATE seasons SET ecosystem='women' WHERE league_id='coastal'");
  const team = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' LIMIT 1",
      )
      .get()!.id,
  );
  expect(() => assertPlayerEligible(db, player, team)).not.toThrow();
  const other = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL AND player_id<>? LIMIT 1",
      )
      .get(player)!.player_id,
  );
  expect(() => assertPlayerEligible(db, other, team)).toThrow();
  expect(() =>
    db
      .prepare('INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,?,?)')
      .run(other, team, 'batter', 55),
  ).toThrow();
});

it('rolls back farm attachment and detachment when assignments would become ineligible', () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  db.exec(`UPDATE leagues SET classification='earth' WHERE id='coastal';
    UPDATE club_farm_links SET active=0 WHERE kind='automatic' AND parent_team_id IN
      (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal');
    INSERT OR IGNORE INTO player_ecosystems SELECT id,'women' FROM players;
    UPDATE seasons SET ecosystem='women' WHERE league_id='continental'`);
  const affiliate = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1`,
      )
      .get()!.id,
  );
  const players = db
    .prepare('SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL')
    .all(affiliate);
  for (const p of players) setPlayerEcosystems(db, String(p.player_id), ['men']);
  expect(() => replaceAutomaticFarmWithAffiliate(db, 'north-1', affiliate)).toThrow('ineligible');
  expect(
    db
      .prepare(
        "SELECT 1 FROM club_farm_links WHERE parent_team_id='north-1' AND kind='explicit' AND active=1",
      )
      .get(),
  ).toBeUndefined();
  for (const p of players) setPlayerEcosystems(db, String(p.player_id), ['men', 'women']);
  replaceAutomaticFarmWithAffiliate(db, 'north-1', affiliate);
  for (const p of players) setPlayerEcosystems(db, String(p.player_id), ['women']);
  expect(() => removeExplicitFarmAffiliate(db, 'north-1')).toThrow('ineligible');
  expect(
    db
      .prepare(
        "SELECT active FROM club_farm_links WHERE parent_team_id='north-1' AND farm_team_id=?",
      )
      .get(affiliate)?.active,
  ).toBe(1);
});

it('rejects a cross-ecosystem trade when eligibility changes after preview', () => {
  using db = fixture();
  initializeLeague(db, { seed: 73, preset: 'short', league: 'coastal' });
  const other = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1`,
      )
      .get()!.id,
  );
  db.exec(`INSERT OR IGNORE INTO player_ecosystems SELECT id,'women' FROM players;
    UPDATE seasons SET ecosystem='women' WHERE league_id='coastal'`);
  const a = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot LIMIT 1",
    )
    .get()!;
  const b = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot LIMIT 1",
    )
    .get(other)!;
  const first = String(a.player_id),
    second = String(b.player_id);
  setPlayerEcosystems(db, first, ['men', 'women']);
  setPlayerEcosystems(db, second, ['men', 'women']);
  const seasonA = complete(db),
    seasonB = complete(db, 'coastal');
  db.exec(`UPDATE leagues SET ecosystem='women' WHERE id='coastal';
    UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0`);
  const proposal = {
    key: 'ecosystem-trade',
    a: tradeClub(db, 'north-1', seasonA)!,
    b: tradeClub(db, other, seasonB)!,
    fromA: [first],
    fromB: [second],
    playerRevisions: Object.fromEntries(
      [first, second].map((id) => [
        id,
        Number(db.prepare('SELECT revision FROM players WHERE id=?').get(id)!.revision),
      ]),
    ),
    evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100 },
  };
  assertPlayerEligible(db, first, other);
  setPlayerEcosystems(db, first, ['men']);
  expect(() => inTransaction(db, () => settleTrade(db, proposal, 10))).toThrow('not eligible');
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(first)?.team_id,
  ).toBe('north-1');
});

it.each([true, false])(
  'rechecks autonomous funding authority before freezing, enabled=%s',
  (enabled) => {
    using db = fixture();
    seedCompletedMarketSeason(db);
    db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
    const view = readGovernance(db, 'continental');
    db.prepare("UPDATE league_presidents SET approach='growth' WHERE id=?").run(
      String(view.presidentId),
    );
    saveGovernance(db, 'continental', {
      ...view,
      policy: { ...view.policy, autonomy: true, funding: true },
    });
    inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', 0));
    const decision = db.prepare("SELECT * FROM league_decisions WHERE category='funding'").get()!;
    expect(decision.status).toBe('approved');
    if (!enabled) {
      const current = readGovernance(db, 'continental');
      saveGovernance(db, 'continental', {
        ...current,
        policy: { ...current.policy, fundingEnabled: false },
      });
    }
    inTransaction(db, () => {
      freezeSeasonFunding(db, 'continental-1', (id) => frontOfficePolicyRecord(db, id).quirks);
      closeFundingDecisions(db, 'continental', 2);
    });
    const adjustments = Number(
      db
        .prepare(
          'SELECT coalesce(sum(president_adjustment),0) AS n FROM club_season_allocations WHERE club_season_ordinal=2',
        )
        .get()!.n,
    );
    expect(adjustments > 0).toBe(enabled);
    expect(
      db.prepare('SELECT status FROM league_decisions WHERE id=?').get(String(decision.id))?.status,
    ).toBe(enabled ? 'applied' : 'superseded');
  },
);

it('applies one legal rule trial and restores the draft for the following season', () => {
  using db = fixture();
  seedCompletedMarketSeason(db);
  db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
  const view = readGovernance(db, 'continental');
  db.prepare("UPDATE league_presidents SET approach='experimental' WHERE id=?").run(
    String(view.presidentId),
  );
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', 0));
  const decision = db.prepare("SELECT * FROM league_decisions WHERE category='rules'").get()!;
  decideProposal(
    db,
    String(decision.id),
    { action: 'approve', revision: decision.revision },
    'admin',
  );
  const draft = readDraft(db, 'continental');
  const rules = draft.draft.rules;
  publishDraft(db, 'continental', draft.revision, null);
  const frozen = JSON.parse(
    String(db.prepare("SELECT rules FROM seasons WHERE id='continental-2'").get()!.rules),
  );
  expect(frozen.regularSeasonAutomaticRunner).toBe(!rules.regularSeasonAutomaticRunner);
  expect(
    db.prepare('SELECT status FROM league_decisions WHERE id=?').get(String(decision.id))?.status,
  ).toBe('applied');
  expect(readDraft(db, 'continental').draft.rules).toEqual(rules);
});

it('does not reserve a proposed sponsorship after authority is withdrawn', () => {
  using db = fixture();
  initializeCityEconomy(db, 71, Date.now());
  db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
  const view = readGovernance(db, 'continental');
  db.prepare("UPDATE league_presidents SET approach='growth' WHERE id=?").run(
    String(view.presidentId),
  );
  saveGovernance(db, 'continental', {
    ...view,
    policy: { ...view.policy, autonomy: true, sponsorship: true, sponsorshipMax: 1000 },
  });
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', Date.now()));
  const row = db
    .prepare("SELECT * FROM league_decisions WHERE category='sponsorship' ORDER BY subject LIMIT 1")
    .get()!;
  expect(row).toBeDefined();
  const proposal = JSON.parse(String(row.proposal)) as { teamId: string; ordinal: number };
  const current = readGovernance(db, 'continental');
  saveGovernance(db, 'continental', {
    ...current,
    policy: { ...current.policy, sponsorship: false },
  });
  inTransaction(db, () =>
    reserveSponsorships(db, proposal.teamId, proposal.ordinal, 100000, Date.now()),
  );
  expect(approvedSponsorship(db, proposal.teamId, proposal.ordinal)).toBeUndefined();
  expect(
    db.prepare('SELECT status FROM league_decisions WHERE id=?').get(String(row.id))?.status,
  ).toBe('superseded');
});

it('validates sponsorship replacements against the world year', () => {
  using db = fixture();
  const now = Date.UTC(1990, 6, 1);
  initializeCityEconomy(db, 71, now);
  db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
  const view = readGovernance(db, 'continental');
  db.prepare("UPDATE league_presidents SET approach='growth' WHERE id=?").run(
    String(view.presidentId),
  );
  saveGovernance(db, 'continental', { ...view, policy: { ...view.policy, sponsorshipMax: 1000 } });
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', now));
  const decision = db
    .prepare("SELECT * FROM league_decisions WHERE category='sponsorship' LIMIT 1")
    .get()!;
  const proposal = JSON.parse(String(decision.proposal)) as { businessId: string };
  db.prepare('INSERT OR REPLACE INTO business_annual_budgets VALUES(?,1990,1,?)').run(
    proposal.businessId,
    'test',
  );
  expect(() =>
    replaceProposal(
      db,
      String(decision.id),
      {
        revision: decision.revision,
        proposal: { ...proposal, amount: 2 },
      },
      'admin',
      now,
    ),
  ).toThrow();
  replaceProposal(
    db,
    String(decision.id),
    {
      revision: decision.revision,
      proposal: { ...proposal, amount: 1 },
    },
    'admin',
    now,
  );
  expect(
    JSON.parse(
      String(
        db.prepare('SELECT proposal FROM league_decisions WHERE id=?').get(String(decision.id))!
          .proposal,
      ),
    ).amount,
  ).toBe(1);
});

it('retains the original proposal when an admin replaces and approves it', () => {
  using db = fixture();
  seedCompletedMarketSeason(db);
  db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
  const view = readGovernance(db, 'continental');
  db.prepare("UPDATE league_presidents SET approach='growth' WHERE id=?").run(
    String(view.presidentId),
  );
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', 0));
  const decision = db.prepare("SELECT * FROM league_decisions WHERE category='funding'").get()!;
  const proposal = JSON.parse(String(decision.proposal)) as {
    changes: { teamId: string; adjustment: number }[];
  };
  const changed = proposal.changes.map((c, i) => (i === 0 ? { ...c, adjustment: 0 } : c));
  expect(proposal.changes[0].adjustment).toBeGreaterThan(0);
  replaceProposal(
    db,
    String(decision.id),
    {
      revision: decision.revision,
      proposal: { changes: changed },
    },
    'admin',
    0,
  );
  const updated = readGovernance(db, 'continental').decisions.find((d) => d.id === decision.id)!;
  expect(updated.status).toBe('approved');
  expect(updated.versions).toMatchObject([
    { proposal: JSON.parse(String(decision.proposal)), replacedBy: 'admin' },
  ]);
  inTransaction(db, () => {
    freezeSeasonFunding(db, 'continental-1', (id) => frontOfficePolicyRecord(db, id).quirks);
    closeFundingDecisions(db, 'continental', 2);
  });
  expect(
    db
      .prepare(
        'SELECT president_adjustment FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=2',
      )
      .get(changed[0].teamId)?.president_adjustment,
  ).toBe(0);
});

it('rejects the entire funding snapshot when a later club changes before freeze', () => {
  using db = fixture();
  seedCompletedMarketSeason(db);
  db.exec('DELETE FROM league_funding_proposals; DELETE FROM league_decisions');
  const view = readGovernance(db, 'continental');
  db.prepare("UPDATE league_presidents SET approach='growth' WHERE id=?").run(
    String(view.presidentId),
  );
  saveGovernance(db, 'continental', {
    ...view,
    policy: { ...view.policy, autonomy: true, funding: true },
  });
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', 0));
  const decision = db.prepare("SELECT * FROM league_decisions WHERE category='funding'").get()!;
  const changes = (JSON.parse(String(decision.proposal)) as { changes: { teamId: string }[] })
    .changes;
  db.prepare("UPDATE club_budgets SET funding_mode='manual' WHERE team_id=?").run(
    changes.at(-1)!.teamId,
  );
  inTransaction(db, () =>
    freezeSeasonFunding(db, 'continental-1', (id) => frontOfficePolicyRecord(db, id).quirks),
  );
  expect(
    db.prepare('SELECT status FROM league_decisions WHERE id=?').get(String(decision.id))?.status,
  ).toBe('superseded');
  expect(
    db
      .prepare(
        'SELECT coalesce(sum(president_adjustment),0) AS n FROM club_season_allocations WHERE club_season_ordinal=2',
      )
      .get()?.n,
  ).toBe(0);
});

it('filters career statistics and records by frozen ecosystem', () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  const player = String(db.prepare('SELECT id FROM players ORDER BY id LIMIT 1').get()!.id);
  const teams = ['continental-1', 'coastal-1'].map((season) =>
    String(
      db
        .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 1')
        .get(season)!.team_id,
    ),
  );
  db.exec(
    "UPDATE seasons SET ecosystem='women' WHERE id='coastal-1'; UPDATE stats_progress SET ready=1",
  );
  const insert = db.prepare(
    "INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,'{}','{}')",
  );
  insert.run('continental-1', teams[0], player, JSON.stringify({ g: 1, h: 2 }), '{}');
  insert.run('coastal-1', teams[1], player, JSON.stringify({ g: 1, h: 3 }), '{}');
  const read = createStatsReader(db);
  const career = (ecosystem?: string) =>
    read(parseStatsQuery({ timeframe: 'career', ecosystem, sort: 'h' }));
  expect(career().rows.find((r) => r.id === player)?.values.h).toBe(5);
  expect(career('women').rows.find((r) => r.id === player)?.values.h).toBe(3);
  inTransaction(db, () =>
    saveCandidates(db, [
      {
        tier: recordScope('sun', 'women'),
        phase: 'regular',
        kind: 'hits',
        key: 'test',
        type: 'player',
        subject: player,
        league: 'coastal',
        season: 'coastal-1',
        value: 3,
      },
    ]),
  );
  expect(readRecordLeaders(db, 'sun', 'regular')).toEqual([]);
  expect(readRecordLeaders(db, 'women/sun', 'regular')).toHaveLength(1);
});

it('publishes paired cross-ecosystem fixtures at different season numbers', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'slice25-shared-'));
  const db = openLeagueDatabase(directory);
  try {
    initializeInterleague(db, { seed: 71, preset: 'full' });
    seedCompletedMarketSeason(db, 'coastal');
    const earlier = readDraft(db, 'coastal');
    const standalone = saveDraft(db, 'coastal', {
      revision: earlier.revision,
      draft: { ...earlier.draft, partner: '' },
    });
    publishDraft(db, 'coastal', standalone.revision, null);
    seedCompletedMarketSeason(db, 'continental');
    seedCompletedMarketSeason(db, 'coastal');
    db.exec(`INSERT OR IGNORE INTO player_ecosystems(player_id,ecosystem)
    SELECT m.player_id,'women' FROM player_memberships m JOIN team_ecosystems t ON t.team_id=m.team_id
    WHERE t.league_id='coastal' AND m.ended_at IS NULL`);
    const league = managedLeague(db, 'coastal');
    saveManagedLeague(db, 'coastal', { ...league, ecosystem: 'women' });
    const first = readDraft(db, 'continental');
    const second = readDraft(db, 'coastal');
    const a = saveDraft(db, 'continental', {
      revision: first.revision,
      draft: { ...first.draft, partner: 'coastal' },
    });
    const b = saveDraft(db, 'coastal', {
      revision: second.revision,
      draft: { ...second.draft, partner: 'continental' },
    });
    publishDraft(db, 'continental', a.revision, b.revision);
    expect(
      db
        .prepare(
          `SELECT count(*) AS n FROM scheduled_games
    WHERE away_season_id IS NOT NULL AND season_id IN ('continental-2','coastal-3')`,
        )
        .get()!.n,
    ).toBeGreaterThan(0);
    expect(db.prepare("SELECT ecosystem FROM seasons WHERE id='coastal-1'").get()?.ecosystem).toBe(
      'men',
    );
    expect(db.prepare("SELECT ecosystem FROM seasons WHERE id='coastal-3'").get()?.ecosystem).toBe(
      'women',
    );
    const fixture = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
      away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
      FROM scheduled_games WHERE away_season_id IS NOT NULL AND season_id IN ('continental-2','coastal-3')
      ORDER BY id LIMIT 1`,
      )
      .get() as unknown as Parameters<typeof freezeGame>[2];
    const seasons = new Map(readCurrentSeasons(db).map((season) => [season.id, season]));
    const frozen = freezeGame(db, seasons, fixture, 1);
    const playback = createLeaguePlayback(frozen);
    const writer = createWriteQueue(join(directory, 'world.sqlite'));
    try {
      await writer.write([startGameWrite(fixture.id, frozen, playback.snapshot())]);
      const events: GameEvent[] = [];
      while (playback.snapshot().status !== 'final') {
        const event = playback.advance();
        if (event) events.push(event);
      }
      await writer.write(
        checkpointWrites(
          fixture.id,
          0,
          events,
          playback.snapshot(),
          0,
          playback.pitchingDecisions(),
          playback.notablePlays(),
          false,
          playback.situationalStats(),
        ),
      );
    } finally {
      await writer.close();
    }
    const finals = db
      .prepare(
        `SELECT g.id,g.season_id,g.away_season_id FROM scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id WHERE g.away_season_id IS NOT NULL
      AND g.season_id IN ('continental-2','coastal-3')`,
      )
      .all();
    expect(finals.length).toBeGreaterThan(0);
    for (const game of finals) {
      expect(
        db.prepare('SELECT 1 FROM record_game_receipts WHERE game_id=?').get(String(game.id)),
      ).toBeDefined();
      const boxes = JSON.parse(
        String(
          db
            .prepare('SELECT box_score FROM league_game_results WHERE game_id=?')
            .get(String(game.id))!.box_score,
        ),
      ) as Record<'away' | 'home', TeamBoxScore>;
      for (const side of ['away', 'home'] as const) {
        const season = side === 'away' ? game.away_season_id : game.season_id;
        const player = boxes[side].batting[0].playerId;
        const ecosystem = db
          .prepare('SELECT ecosystem FROM seasons WHERE id=?')
          .get(String(season))!.ecosystem;
        expect(['men', 'women']).toContain(ecosystem);
        expect(
          db
            .prepare('SELECT 1 FROM stats_player_totals WHERE season_id=? AND player_id=? LIMIT 1')
            .get(String(season), player),
        ).toBeDefined();
        expect(
          db
            .prepare(
              'SELECT 1 FROM league_game_streak_metrics WHERE game_id=? AND season_id=? AND player_id=?',
            )
            .get(String(game.id), String(season), player),
        ).toBeDefined();
      }
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('preserves governance decisions on retry', () => {
  using db = fixture();
  ensurePresident(db, 'continental');
  const view = readGovernance(db, 'continental');
  expect(view.policy.autonomy).toBe(false);
  db.prepare("UPDATE league_presidents SET approach='experimental' WHERE id=?").run(
    String(view.presidentId),
  );
  saveGovernance(db, 'continental', { ...view, policy: { ...view.policy, sponsorshipMax: 1000 } });
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', Date.now()));
  const before = readGovernance(db, 'continental');
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', Date.now()));
  expect(readGovernance(db, 'continental').decisions).toEqual(before.decisions);
  const pending = before.decisions.find((d) => d.status === 'pending')!;
  expect(pending).toBeDefined();
  decideProposal(db, pending.id, { action: 'reject', revision: pending.revision }, 'admin');
  inTransaction(db, () => evaluatePresident(db, 'continental', 'continental-1', Date.now()));
  expect(db.prepare('SELECT status FROM league_decisions WHERE id=?').get(pending.id)?.status).toBe(
    'rejected',
  );
});
