import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  saveFrontOfficePolicy,
  frontOfficePolicyRecord,
} from '#server/baseball/offseason/windows/repository';
import { beginTick } from '../capture.ts';
import { candidateCohesion, cohesionRankingShare, cohesionRenewalFit } from '../cohesion.ts';
import type { Candidate, ClubData } from '../models.ts';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { rankValue } from '../proposals.ts';
import { evaluatePlayer, shouldRenew } from '#server/baseball/offseason/evaluation/valuation';
import { createPreferences } from '#server/baseball/offseason/evaluation/preferences';
import { marketPolicy } from '#data/offseason/market-policy';
import { fixture, complete } from './market-fixture.ts';

it('freezes destination fit for renewals and leaves neutral offices unchanged', () => {
  using db = fixture();
  const team = String(
    db.prepare('SELECT team_id FROM season_clubs ORDER BY team_id LIMIT 1').get()!.team_id,
  );
  db.prepare('UPDATE player_contracts SET seasons=1 WHERE team_id=?').run(team);
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.interests',json('["shared"]'),'$.quirks',json('[]'))
    WHERE id IN (SELECT id FROM club_roster WHERE team_id=? AND retired=0)`,
  ).run(team);
  inTransaction(db, () =>
    saveFrontOfficePolicy(db, team, frontOfficePolicyRecord(db, team).revision, [
      { key: 'cohesion', strength: 1 },
    ]),
  );
  complete(db);
  inTransaction(db, () => beginTick(db, 1_000_000));
  const row = db
    .prepare('SELECT tick_id,data,candidates FROM offseason_tick_clubs WHERE team_id=?')
    .get(team)!;
  const data = JSON.parse(String(row.data)) as ClubData;
  const id = (JSON.parse(String(row.candidates)) as string[]).find((candidate) =>
    data.cohesion?.roster.some(({ id }) => id === candidate),
  );
  expect(id).toBeDefined();
  const snapshot = capturePlayerSnapshot(db, 'test', id!, team);
  const fit = candidateCohesion(snapshot, data)!;
  expect(fit.components.fit).toBeCloseTo(0.25);
  expect(cohesionRankingShare({ cohesion: fit }, data)).toBeCloseTo(0.0125);
  expect(
    cohesionRankingShare({ cohesion: fit }, { ...data, effectiveFrontOffice: undefined }),
  ).toBe(0);
  const need = {
    role: snapshot.role === 'pitcher' ? ('bullpen' as const) : ('bench' as const),
    classification: 'sun' as const,
  };
  const valuation = {
    ...evaluatePlayer(snapshot, need),
    legal: true,
    ability: 100,
    historyAdjustment: 0,
    styleAdjustment: 0,
    upsideAdjustment: 0,
    value: 100,
    salaryAnchor: 100,
  };
  const candidate: Candidate = {
    snapshot,
    need,
    valuation,
    cohesion: fit,
    preferences: createPreferences(id!, 0),
    lastTeamId: null,
    reservationSalary: 100,
  };
  const neutralCandidate = { ...candidate, cohesion: undefined };
  expect(rankValue(candidate, data)).toBeGreaterThan(rankValue(neutralCandidate, data));
  expect(rankValue(candidate, { ...data, effectiveFrontOffice: undefined })).toBe(
    rankValue(neutralCandidate, { ...data, effectiveFrontOffice: undefined }),
  );
  expect(
    rankValue({ ...neutralCandidate, valuation: { ...valuation, ability: 120 } }, data),
  ).toBeGreaterThan(rankValue(candidate, data));
  const floor =
    marketPolicy.renewalFitFloor +
    marketPolicy.renewalFitTurnoverRange * data.policy.willingnessToChange -
    marketPolicy.renewalFitContinuityDiscount * data.policy.continuity;
  expect(shouldRenew({ legal: true, fit: floor - 0.005 }, data.policy)).toBe(false);
  expect(
    shouldRenew(
      { legal: true, fit: cohesionRenewalFit(floor - 0.005, candidate, data) },
      data.policy,
    ),
  ).toBe(true);
  expect(shouldRenew({ legal: false, fit: 1 }, data.policy)).toBe(false);
  db.prepare(`UPDATE players SET player=json_set(player,'$.interests',json('[]')) WHERE id=?`).run(
    id!,
  );
  const saved = JSON.parse(
    String(
      db
        .prepare('SELECT data FROM offseason_tick_clubs WHERE tick_id=? AND team_id=?')
        .get(row.tick_id, team)!.data,
    ),
  ) as ClubData;
  expect(candidateCohesion(snapshot, saved)).toEqual(fit);
  const neutral = db
    .prepare('SELECT data FROM offseason_tick_clubs WHERE team_id<>? LIMIT 1')
    .get(team);
  expect(neutral).toBeDefined();
});
