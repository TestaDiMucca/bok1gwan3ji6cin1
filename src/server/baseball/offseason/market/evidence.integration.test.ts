import { expect, it } from 'vitest';
import { marketPolicy } from '#data/offseason/market-policy';
import type { PlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer } from '#server/baseball/offseason/evaluation/valuation';
import { associatePlayer } from '#server/baseball/players/memberships';
import { fixture, complete, step, unsignedBatter } from './tests/market-fixture.ts';
import type { ClubData } from './models.ts';

it('freezes private farm performance at market capture and uses it in the ordinary valuation', () => {
  using db = fixture();
  const teamId = 'north-1';
  const candidate = unsignedBatter(db, 'Farm Evidence');
  const season = db
    .prepare(
      "SELECT id,number FROM seasons WHERE league_id='continental' ORDER BY number DESC LIMIT 1",
    )
    .get() as { id: string; number: number };
  const comparison = String(
    db
      .prepare(
        "SELECT player_id AS id FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL ORDER BY slot LIMIT 1",
      )
      .get(teamId)!.id,
  );
  const vacancy = db
    .prepare(
      `SELECT player_id AS id FROM player_memberships
       WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1`,
    )
    .get(teamId);
  associatePlayer(db, String(vacancy!.id), null);
  db.exec('DELETE FROM club_farm_links');
  db.prepare(
    `UPDATE players SET retired=1 WHERE id<>? AND retired=0
       AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL)
       AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=players.id AND c.status='active')`,
  ).run(candidate);
  complete(db);
  const insert = db.prepare(
    `INSERT INTO stats_player_totals(season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing)
     VALUES(?,'regular',?,?,?,'{}','{}','{}')`,
  );
  const farmSeason = 'farm-period:earth:2026';
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,classification)
    SELECT ?,'__farm_pool__earth',2026,seed,preset,rules,tuning_profile,'earth' FROM seasons WHERE id=?`,
  ).run(farmSeason, season.id);
  const farmTeam = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='__farm_pool__earth' ORDER BY t.id LIMIT 1",
      )
      .get()!.id,
  );
  insert.run(
    farmSeason,
    farmTeam,
    candidate,
    JSON.stringify({ pa: 200, ab: 180, h: 70, bb: 15, hbp: 2, sf: 3, tb: 130 }),
  );
  insert.run(
    farmSeason,
    farmTeam,
    comparison,
    JSON.stringify({ pa: 200, ab: 180, h: 40, bb: 5, hbp: 0, sf: 3, tb: 55 }),
  );
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  step(db, Date.parse('2026-12-14T12:00:00Z'));

  const tickClub = db
    .prepare('SELECT data FROM offseason_tick_clubs WHERE tick_id=1 AND team_id=?')
    .get(teamId) as { data: string };
  const data = JSON.parse(tickClub.data) as ClubData;
  const farm = data.privateFarmPerformance?.[candidate];
  expect(farm).toMatchObject({
    role: 'batter',
    classification: 'earth',
    year: 2026,
    sample: 200,
  });
  expect(
    JSON.parse(
      String(
        db
          .prepare('SELECT candidates FROM offseason_tick_clubs WHERE tick_id=1 AND team_id=?')
          .get(teamId)!.candidates,
      ),
    ),
  ).toContain(candidate);

  for (let count = 0; count < 200; count++) {
    const state = db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state;
    if (state === 'settling') break;
    step(db, Date.parse('2026-12-14T12:00:00Z'));
  }
  const valuation = db
    .prepare('SELECT evidence FROM offseason_valuations WHERE player_id=? AND team_id=?')
    .get(candidate, teamId);
  expect(valuation).toBeTruthy();
  const savedSnapshot = db
    .prepare('SELECT snapshot FROM offseason_player_snapshots WHERE player_id=? AND team_id=?')
    .get(candidate, teamId) as { snapshot: string };
  const snapshot = JSON.parse(savedSnapshot.snapshot) as PlayerSnapshot;
  const expected = evaluatePlayer(
    snapshot,
    {
      role: 'bench',
      need: 0.7,
      classification: data.classification,
      clubPolicy: data.effectiveFrontOffice!.market,
    },
    marketPolicy,
    farm,
  );
  expect(JSON.parse(String(valuation!.evidence))).toEqual(expected);
});
