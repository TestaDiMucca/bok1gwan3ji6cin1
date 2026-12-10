import { expect, it } from 'vitest';
import { defaultClubPolicy, marketPolicy } from '#data/offseason/market-policy';
import { inTransaction } from '#server/storage/database';
import { associatePlayer } from '#server/players/memberships';
import { createPreferences } from '#server/offseason/evaluation/preferences';
import { saveClubPolicy } from '#server/offseason/windows/repository';
import { fixture, complete, round, unsignedBatter } from './market-fixture.ts';
import type { Proposal } from '../models.ts';

it('compares absolute salary against one player reference when clubs bid their different anchors', () => {
  using db = fixture();
  const clubs = ['north-1', 'north-2'];
  for (const team of clubs) {
    const person = db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1",
      )
      .get(team)!;
    associatePlayer(db, String(person.player_id), null);
    inTransaction(db, () =>
      saveClubPolicy(db, team, 0, {
        ...defaultClubPolicy,
        spendingAggressiveness: team === clubs[0] ? 1 : 0,
      }),
    );
  }
  db.exec('UPDATE club_budgets SET annual_budget=1');
  for (const team of clubs)
    db.prepare('UPDATE club_budgets SET annual_budget=10000 WHERE team_id=?').run(team);
  const id = unsignedBatter(db, 'Money');
  const profile = JSON.parse(
    String(db.prepare('SELECT player FROM players WHERE id=?').get(id)!.player),
  );
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({
      ...profile,
      battingProfile: { ...profile.battingProfile, contact: 1, power: 1, zoneCoverage: 1 },
      fieldingProfile: { handling: 1, arm: 1, exchange: 1 },
      traits: { ...profile.traits, speed: 1, reads: 1 },
    }),
    id,
  );
  const preferences = {
    ...createPreferences(id, 0),
    salary: 1,
    term: 0,
    opportunity: 0,
    prestige: 0,
    hometown: 0,
    scene: 0,
    continuity: 0,
    minimumSalaryFactor: 0,
  };
  db.prepare(
    'UPDATE player_market_preferences SET policy_version=?,preferences=? WHERE player_id=?',
  ).run(marketPolicy.version, JSON.stringify(preferences), id);
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market'");
  round(db, 30000);
  const proposals = db
    .prepare('SELECT data,status FROM offseason_proposals WHERE player_id=? ORDER BY team_id')
    .all(id)
    .map((row) => ({
      proposal: JSON.parse(String(row.data)) as Proposal,
      status: String(row.status),
    }));
  expect(proposals).toHaveLength(2);
  expect(new Set(proposals.map((row) => row.proposal.reservationSalary)).size).toBe(1);
  const richer = proposals.find((row) => row.proposal.teamId === clubs[0])!;
  const cheaper = proposals.find((row) => row.proposal.teamId === clubs[1])!;
  expect(richer.proposal.salary).toBeGreaterThan(cheaper.proposal.salary);
  expect(richer.status).toBe('accepted');
  expect(cheaper.status).toBe('rejected');
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id)!.team_id,
  ).toBe(clubs[0]);
});
