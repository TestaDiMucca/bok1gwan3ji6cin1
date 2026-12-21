import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  saveFrontOfficePolicy,
  frontOfficePolicyRecord,
} from '#server/baseball/offseason/windows/repository';
import { fixture, complete, step, preferences } from './market-fixture.ts';

it('renews farm employees with their actual playing class and keeps the parent as employer', () => {
  using db = fixture();
  const link = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get()!;
  const person = String(
    db
      .prepare(
        'SELECT player_id AS id FROM player_memberships WHERE team_id=? AND ended_at IS NULL LIMIT 1',
      )
      .get(link.farm)!.id,
  );
  const assignedSlot = Number(
    db
      .prepare('SELECT slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(person)!.slot,
  );
  db.prepare('UPDATE player_contracts SET seasons=1 WHERE player_id=?').run(person);
  preferences(db, person, 0);
  inTransaction(db, () =>
    saveFrontOfficePolicy(
      db,
      String(link.parent),
      frontOfficePolicyRecord(db, String(link.parent)).revision,
      [],
    ),
  );
  complete(db);
  step(db, 30_000);
  for (let i = 0; i < 500; i++) {
    if (db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state === 'settling')
      break;
    step(db, 30_000);
  }
  const data = db
    .prepare('SELECT data FROM offseason_proposals WHERE player_id=? AND tick_id=1')
    .get(person)!;
  expect(data).toBeDefined();
  expect(JSON.parse(String(data.data))).toMatchObject({
    teamId: link.parent,
    slot: assignedSlot,
    classification: 'earth',
    continuity: true,
  });
});
