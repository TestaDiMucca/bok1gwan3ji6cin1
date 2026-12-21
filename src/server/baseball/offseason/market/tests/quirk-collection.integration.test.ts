import { expect, it } from 'vitest';
import { defaultClubPolicy } from '#data/offseason/market-policy';
import { frontOfficeQuirkCatalog } from '#models/front-office-quirks';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import {
  createMarketDecisionObserver,
  createMarketTraceStore,
} from '#server/baseball/offseason/market/diagnostics';
import { saveFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { associatePlayer } from '#server/baseball/players/memberships';
import { fixture, complete, unsignedBatter } from './market-fixture.ts';

it('captures each catalog quirk through the ordinary market collection boundary', () => {
  using db = fixture();
  const clubs = db
    .prepare('SELECT team_id AS id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT ?')
    .all('continental-1', frontOfficeQuirkCatalog.length)
    .map(({ id }) => String(id));
  const runId = 'quirk-collection';
  createMarketTraceStore(db, runId);
  const observer = createMarketDecisionObserver(db, { runId, maxRows: 1200, maxBytes: 1_000_000 });

  db.exec('DELETE FROM club_farm_links');
  clubs.forEach((teamId, index) => {
    const vacancy = db
      .prepare(
        `SELECT player_id AS id FROM player_memberships
         WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1`,
      )
      .get(teamId);
    associatePlayer(db, String(vacancy!.id), null);
    inTransaction(db, () =>
      saveFrontOfficePolicy(db, teamId, 0, [
        { key: frontOfficeQuirkCatalog[index].key, strength: 1 },
      ]),
    );
  });
  for (let index = 0; index < clubs.length * 2; index++) unsignedBatter(db, `Quirk ${index + 1}`);
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");

  for (let step = 0; step < 500; step++) {
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30_000 }, observer));
    if (db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state === 'settling')
      break;
  }

  const frozen = db
    .prepare(
      'SELECT team_id AS teamId,data FROM offseason_tick_clubs WHERE tick_id=1 ORDER BY team_id',
    )
    .all();
  expect(frozen.length).toBeGreaterThanOrEqual(clubs.length);
  const neutral = defaultClubPolicy.spendingAggressiveness;
  const rows = new Map(
    frozen.map(({ teamId, data }) => [
      String(teamId),
      JSON.parse(String(data)) as { effectiveFrontOffice: Record<string, unknown> },
    ]),
  );
  for (const [index, teamId] of clubs.entries()) {
    const effective = rows.get(teamId)!.effectiveFrontOffice;
    switch (frontOfficeQuirkCatalog[index].key) {
      case 'stingy':
        expect(effective.annualSalaryCapRate).toBeGreaterThan(0);
        break;
      case 'bigSpender':
        expect(
          (effective.market as { spendingAggressiveness: number }).spendingAggressiveness,
        ).toBeGreaterThan(neutral);
        break;
      case 'cashCow':
        expect(effective.candidatePerformanceWeight).toBeLessThan(1);
        break;
      case 'homegrown':
        expect(effective.organizationPreference).toBeGreaterThan(0);
        break;
      case 'bargainHunter':
        expect(effective.valueCeilingMultiplier).toBeLessThan(1);
        break;
      case 'contender':
        expect(effective.upsideWeight).toBeLessThan(1);
        break;
      case 'depthFirst':
        expect(effective.depthPreference).toBeGreaterThan(0);
        break;
      case 'secondChances':
        expect(effective.requiresLowerClassExperience).toBe(true);
        break;
    }
  }
  const decisions = db
    .prepare(
      'SELECT team_id AS teamId,outcome,reason,details FROM simulator_trace WHERE run_id=? AND stage=?',
    )
    .all(runId, 'evaluation');
  const tracedTeams = new Set(decisions.map(({ teamId }) => String(teamId)));
  expect(tracedTeams.size).toBe(clubs.length);
  for (const [index, teamId] of clubs.entries()) {
    const expectedPolicy = rows.get(teamId)!.effectiveFrontOffice;
    const teamDecisions = decisions.filter((decision) => String(decision.teamId) === teamId);
    const eligible = teamDecisions.filter((decision) => String(decision.outcome) === 'eligible');
    if (frontOfficeQuirkCatalog[index].key === 'secondChances') {
      const filtered = teamDecisions.filter(
        (decision) => String(decision.reason) === 'second-chances-eligibility',
      );
      expect(filtered.length).toBeGreaterThan(0);
      for (const decision of filtered)
        expect(JSON.parse(String(decision.details))).toMatchObject({
          required: true,
          hasLowerClassExperience: false,
        });
      continue;
    }
    expect(eligible.length).toBeGreaterThan(0);
    for (const decision of eligible) {
      expect(JSON.parse(String(decision.details))).toMatchObject({
        effectiveFrontOffice: expectedPolicy,
      });
    }
  }
});
