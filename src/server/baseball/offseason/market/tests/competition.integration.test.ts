import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { associatePlayer } from '#server/baseball/players/memberships';
import { defaultClubPolicy } from '#data/offseason/market-policy';
import { saveClubPolicy } from '#server/baseball/offseason/windows/repository';
import { saveFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { replaceAutomaticFarmWithAffiliate } from '#server/baseball/farms/provisioning/default-farms';
import { fixture, complete, unsignedBatter, step, round, preferences } from './market-fixture.ts';
import { compactMarketHistory } from '../retention.ts';
import { reserveOffer } from '#server/baseball/offseason/finance/operations';

function setup() {
  const db = fixture();
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  // These cases exercise outside market competition; separate coverage exercises farm-first callups.
  db.prepare(
    `UPDATE players SET retired=1 WHERE id IN (
       SELECT m.player_id FROM player_memberships m JOIN teams t ON t.id=m.team_id
       JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE m.ended_at IS NULL AND l.competition_kind='farm'
     )`,
  ).run();
  const other = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1",
      )
      .get()!.id,
  );
  db.prepare("UPDATE seasons SET classification='earth' WHERE league_id='coastal'").run();
  for (const team of ['north-1', other]) {
    const person = db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1",
      )
      .get(team)!;
    associatePlayer(db, String(person.player_id), null);
    inTransaction(db, () =>
      saveClubPolicy(db, team, 0, {
        ...defaultClubPolicy,
        spendingAggressiveness: team === 'north-1' ? 1 : 0,
      }),
    );
  }
  db.prepare('UPDATE club_budgets SET annual_budget=1 WHERE team_id NOT IN (?,?)').run(
    'north-1',
    other,
  );
  const player = unsignedBatter(db, 'Candidate');
  unsignedBatter(db, 'Second');
  const pool = db
    .prepare(
      'SELECT id FROM players p WHERE NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)',
    )
    .all();
  for (const row of pool)
    preferences(db, String(row.id), 0, {
      salary: 0,
      term: 0,
      opportunity: 0,
      prestige: 1,
      hometown: 0,
      scene: 0,
      continuity: 0,
    });
  complete(db);
  complete(db, 'coastal');
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  return { db, player, other };
}

function collect(db: ReturnType<typeof fixture>, now = 30000) {
  step(db, now);
  for (let i = 0; i < 1000; i++) {
    if (
      db
        .prepare(
          'SELECT state FROM offseason_ticks WHERE id=(SELECT active_tick FROM offseason_clock WHERE id=1)',
        )
        .get()?.state === 'settling'
    )
      return;
    step(db, now);
  }
  throw new Error('Collection did not complete.');
}

it('collects competing classes together, makes one public offer per club and commits one winner', () => {
  const { db, other } = setup();
  try {
    db.exec(`INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
      SELECT NULL,p.id,NULL,0,5 FROM players p WHERE p.retired=0 AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)`);
    collect(db);
    const proposals = db
      .prepare('SELECT player_id,team_id FROM offseason_proposals ORDER BY team_id')
      .all();
    expect(proposals).toHaveLength(2);
    expect(new Set(proposals.map((p) => p.player_id)).size).toBe(1);
    expect(new Set(proposals.map((p) => p.team_id))).toEqual(new Set(['north-1', other]));
    const id = String(proposals[0].player_id);
    const offers = db.prepare('SELECT * FROM offseason_offers ORDER BY id').all();
    expect(offers).toHaveLength(2);
    const frozen = new Map(
      offers.map((offer) => [
        String(offer.operation_key),
        JSON.parse(
          String(
            db
              .prepare('SELECT snapshot FROM offseason_player_snapshots WHERE operation_key=?')
              .get(offer.operation_key)!.snapshot,
          ),
        ),
      ]),
    );
    inTransaction(db, () => compactMarketHistory(db));
    for (const offer of offers)
      expect(
        db
          .prepare(
            "SELECT json_extract(snapshot,'$.version') AS version FROM offseason_player_snapshots WHERE operation_key=?",
          )
          .get(offer.operation_key)?.version,
      ).toBe(1);
    expect(
      db.prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL').get(id),
    ).toBeUndefined();
    for (let i = 0; i < 100; i++) {
      if (
        db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick === null
      )
        break;
      step(db, 30000);
    }
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_proposals WHERE status='accepted'").get()!.n,
    ).toBe(1);
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_proposals WHERE status='rejected'").get()!.n,
    ).toBe(1);
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_offers WHERE status='live'").get()!.n,
    ).toBe(0);
    const receipts = () =>
      db.prepare('SELECT * FROM contract_operations ORDER BY operation_key').all();
    const before = receipts();
    expect(inTransaction(db, () => compactMarketHistory(db))).toBeGreaterThan(0);
    expect(receipts()).toEqual(before);
    for (const offer of offers) {
      const receipt = db
        .prepare('SELECT payload FROM contract_operations WHERE operation_key=?')
        .get(offer.operation_key)!;
      const [playerId, teamId, operationKey, salary, seasons, source, revision] = JSON.parse(
        String(receipt.payload),
      );
      reserveOffer(db, playerId, teamId, { operationKey, salary, seasons, source }, revision);
      expect(() =>
        reserveOffer(
          db,
          playerId,
          teamId,
          { operationKey, salary: salary + 1, seasons, source },
          revision,
        ),
      ).toThrow('different terms');
      const snapshot = db
        .prepare('SELECT snapshot FROM offseason_player_snapshots WHERE operation_key=?')
        .get(operationKey)!;
      expect(JSON.parse(String(snapshot.snapshot))).toMatchObject({ version: 2, playerId, teamId });
      expect(JSON.parse(String(snapshot.snapshot))).not.toHaveProperty('base');
      const original = frozen.get(operationKey);
      expect(JSON.parse(String(snapshot.snapshot))).toMatchObject({
        playerRevision: original.playerRevision,
        teamRevision: original.teamRevision,
        affinity: original.affinity.value,
        evidence: original.evidence,
        readiness: original.readiness,
      });
    }
    expect(
      db
        .prepare(
          'SELECT count(*) AS n FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
        )
        .get(id)!.n,
    ).toBe(1);
    const membership = db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id)!;
    expect(
      db.prepare('SELECT club_id,games_out FROM player_injuries WHERE player_id=?').get(id),
    ).toMatchObject({ club_id: membership.team_id, games_out: 5 });
    expect(
      db
        .prepare("SELECT count(*) AS n FROM offseason_windows WHERE phase='market' AND round=1")
        .get()!.n,
    ).toBe(2);
  } finally {
    db.close();
  }
});

it('places a market offer in the first legal open slot when higher roster slots remain filled', () => {
  const { db } = setup();
  try {
    db.exec("UPDATE club_farm_links SET active=0 WHERE kind='automatic'");
    const released = db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot=10 AND ended_at IS NULL",
      )
      .get();
    const shifted = db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot=12 AND ended_at IS NULL",
      )
      .get();
    associatePlayer(db, String(released!.player_id), null);
    db.prepare(
      "UPDATE player_memberships SET slot=13 WHERE player_id=? AND team_id='north-1' AND ended_at IS NULL",
    ).run(shifted!.player_id);

    collect(db);

    const proposal = db
      .prepare("SELECT data FROM offseason_proposals WHERE team_id='north-1' ORDER BY id LIMIT 1")
      .get();
    expect(JSON.parse(String(proposal!.data)).slot).toBe(10);
  } finally {
    db.close();
  }
});

it('claims one shared unsigned candidate for one organization need before club collection', () => {
  const { db, player, other } = setup();
  try {
    db.exec(
      "UPDATE club_farm_links SET active=0 WHERE kind='automatic' AND parent_team_id IN (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal')",
    );
    db.prepare("UPDATE leagues SET classification='earth' WHERE id='coastal'").run();
    replaceAutomaticFarmWithAffiliate(db, 'north-1', other);
    db.prepare(
      `UPDATE players SET retired=1 WHERE id<>? AND retired=0
       AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL)
       AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=players.id AND c.status='active')`,
    ).run(player);

    collect(db);

    const claims = db
      .prepare(
        'SELECT root_team_id AS root,player_id AS player,team_id AS team,role,need FROM offseason_tick_org_claims WHERE tick_id=1',
      )
      .all();
    expect(claims).toEqual([
      { root: 'north-1', player, team: other, role: 'batter', need: 'batter-coverage' },
    ]);
    expect(
      db.prepare('SELECT team_id FROM offseason_proposals WHERE player_id=?').all(player),
    ).toEqual([{ team_id: other }]);
  } finally {
    db.close();
  }
});

it('does not let an ineligible Second Chances club claim a candidate from its affiliate', () => {
  const { db, player, other } = setup();
  try {
    db.exec(
      "UPDATE club_farm_links SET active=0 WHERE kind='automatic' AND parent_team_id IN (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal')",
    );
    db.prepare("UPDATE leagues SET classification='earth' WHERE id='coastal'").run();
    replaceAutomaticFarmWithAffiliate(db, 'north-1', other);
    const profile = JSON.parse(
      String(db.prepare('SELECT player FROM players WHERE id=?').get(player)!.player),
    );
    profile.quirks =
      profile.quirks?.filter(({ key }: { key: string }) => key !== 'journeyman') ?? [];
    db.prepare('UPDATE players SET player=? WHERE id=?').run(JSON.stringify(profile), player);
    db.prepare(
      `UPDATE players SET retired=1 WHERE id<>? AND retired=0
       AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL)
       AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=players.id AND c.status='active')`,
    ).run(player);
    const policy = saveFrontOfficePolicy(db, 'north-1', 0, [{ key: 'secondChances', strength: 1 }]);
    expect(policy.quirks).toEqual([{ key: 'secondChances', strength: 1 }]);

    collect(db);

    expect(
      db.prepare('SELECT team_id AS teamId FROM offseason_proposals WHERE player_id=?').all(player),
    ).toEqual([{ teamId: other }]);
  } finally {
    db.close();
  }
});

it('keeps a two-way pitcher from filling a primary batter vacancy beyond the pitcher target', () => {
  const { db } = setup();
  try {
    const pitcher = draftPlayer(db, { role: 'pitcher' });
    const profile = JSON.parse(
      String(db.prepare('SELECT player FROM players WHERE id=?').get(pitcher.id)!.player),
    );
    profile.twoWay = {
      role: 'batter',
      position: 'C',
      bats: 'right',
      penaltyScale: 1,
      battingProfile: { contact: 1, power: 1, discipline: 1 },
    };
    db.prepare('UPDATE players SET player=? WHERE id=?').run(JSON.stringify(profile), pitcher.id);
    preferences(db, pitcher.id, 0);
    round(db, 30000);
    expect(
      db.prepare('SELECT 1 FROM offseason_proposals WHERE player_id=?').get(pitcher.id),
    ).toBeUndefined();
    expect(
      db
        .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
        .get(pitcher.id),
    ).toBeUndefined();
  } finally {
    db.close();
  }
});

it('rejects a stale club proposal without rolling back another club, while readiness updates retain a frozen offer', () => {
  const { db } = setup();
  try {
    collect(db);
    const proposal = db
      .prepare("SELECT player_id FROM offseason_proposals WHERE team_id='north-1'")
      .get()!;
    db.exec("UPDATE teams SET revision=revision+1 WHERE id='north-1'");
    db.prepare(
      'UPDATE player_readiness SET readiness=readiness+0.1,revision=revision+1 WHERE player_id=?',
    ).run(proposal.player_id);
    for (let i = 0; i < 100; i++) {
      if (
        db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick === null
      )
        break;
      step(db, 30000);
    }
    expect(
      db.prepare("SELECT status FROM offseason_proposals WHERE team_id='north-1'").get()!.status,
    ).toBe('stale');
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_proposals WHERE status='accepted'").get()!.n,
    ).toBe(1);
    expect(inTransaction(db, () => compactMarketHistory(db))).toBeGreaterThan(0);
    expect(
      db.prepare("SELECT status FROM offseason_proposals WHERE team_id='north-1'").get()!.status,
    ).toBe('stale');
  } finally {
    db.close();
  }
});

it('rejects affinity changes and retired people observed after the collection snapshot', () => {
  const { db, other } = setup();
  try {
    collect(db);
    const proposal = db.prepare('SELECT player_id FROM offseason_proposals LIMIT 1').get()!;
    db.prepare(
      'UPDATE world_cities SET revision=revision+1 WHERE id=(SELECT city_id FROM teams WHERE id=?)',
    ).run(other);
    db.prepare('UPDATE players SET retired=1,revision=revision+1 WHERE id=?').run(
      proposal.player_id,
    );
    for (let i = 0; i < 100; i++) {
      if (
        db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick === null
      )
        break;
      step(db, 30000);
    }
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_proposals WHERE status='accepted'").get()!.n,
    ).toBe(0);
    expect(
      db.prepare("SELECT count(*) AS n FROM offseason_offers WHERE status='live'").get()!.n,
    ).toBe(0);
  } finally {
    db.close();
  }
});

it('keeps the last exclusive expiry out of other leagues until the next shared tick', () => {
  const { db } = setup();
  try {
    const person = String(
      db
        .prepare(
          "SELECT player_id FROM player_contracts WHERE team_id='north-1' AND status='active' LIMIT 1",
        )
        .get()!.player_id,
    );
    db.prepare("UPDATE player_contracts SET seasons=1 WHERE player_id=? AND status='active'").run(
      person,
    );
    db.prepare(
      "INSERT OR IGNORE INTO contract_season_credits SELECT id,'continental-1',1 FROM player_contracts WHERE player_id=? AND status='active'",
    ).run(person);
    preferences(db, person, 100);
    db.exec("UPDATE offseason_windows SET phase='renewing',round=2 WHERE league_id='continental'");
    round(db, 30000);
    expect(
      db
        .prepare(
          'SELECT 1 FROM offseason_tick_players WHERE tick_id=1 AND player_id=? AND source_team_id IS NULL',
        )
        .get(person),
    ).toBeUndefined();
    expect(
      db
        .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
        .get(person),
    ).toBeUndefined();
    step(db, 60000);
    expect(
      db
        .prepare(
          'SELECT 1 FROM offseason_tick_players WHERE tick_id=2 AND player_id=? AND source_team_id IS NULL',
        )
        .get(person),
    ).toBeDefined();
  } finally {
    db.close();
  }
});
