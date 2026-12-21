import { expect, it } from 'vitest';
import { beginTick } from '#server/baseball/offseason/market/capture';
import { inTransaction } from '#server/infrastructure/storage/database';
import { complete, fixture } from '#server/baseball/offseason/market/tests/market-fixture';
import {
  frontOfficePolicyRecord,
  readFrontOfficePolicy,
  saveFrontOfficePolicy,
} from '#server/baseball/offseason/windows/repository';

it('persists generated quirks once and freezes them into the market collection', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', 10_000);
  const teamId = 'north-1';
  const initial = frontOfficePolicyRecord(db, teamId);
  expect(frontOfficePolicyRecord(db, teamId)).toEqual(initial);
  inTransaction(db, () => beginTick(db, 100_000));
  const tick = Number(
    db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
  );
  const captured = JSON.parse(
    String(
      db
        .prepare('SELECT data FROM offseason_tick_clubs WHERE tick_id=? AND team_id=?')
        .get(tick, teamId)!.data,
    ),
  );
  const nextQuirks = [{ key: 'homegrown', strength: 0.75 }];
  const edited = saveFrontOfficePolicy(db, teamId, initial.revision, nextQuirks);
  expect(edited.quirks).toEqual(nextQuirks);
  expect(readFrontOfficePolicy(db, teamId).revision).toBe(initial.revision + 1);
  const stillCaptured = JSON.parse(
    String(
      db
        .prepare('SELECT data FROM offseason_tick_clubs WHERE tick_id=? AND team_id=?')
        .get(tick, teamId)!.data,
    ),
  );
  expect(stillCaptured.frontOffice).toEqual(captured.frontOffice);
  expect(stillCaptured.effectiveFrontOffice).toEqual(captured.effectiveFrontOffice);
  expect(seasonId).toBe('continental-1');
});
