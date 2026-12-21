import { expect, it } from 'vitest';
import { associatePlayer } from '#server/baseball/players/memberships';
import { createMarketFixture } from '#server/baseball/offseason/fixtures/market';
import { unsignedBatter, round, step } from './market-fixture.ts';
import { beginTick } from '#server/baseball/offseason/market/capture';
import { fixture, complete, preferences } from './market-fixture.ts';
import { draftPlayer } from '#server/application/management/players/player-directory';

it('freezes club style with the market tick so later edits cannot change its evaluations', () => {
  using db = fixture();
  complete(db);
  db.prepare("UPDATE teams SET style='power' WHERE id='north-1'").run();
  beginTick(db, 30_000);
  const row = db.prepare('SELECT data FROM offseason_tick_clubs WHERE team_id=?').get('north-1');
  expect(JSON.parse(String(row?.data)).style).toBe('power');
  db.prepare("UPDATE teams SET style='contact' WHERE id='north-1'").run();
  expect(JSON.parse(String(row?.data)).style).toBe('power');
});

function firstOffer(style: 'balanced' | 'power', seed: number) {
  using db = createMarketFixture(undefined, seed);
  db.exec('DELETE FROM club_farm_links');
  const vacancies = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 3",
    )
    .all();
  for (const { player_id } of vacancies) {
    associatePlayer(db, String(player_id), null);
    db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player_id);
  }
  db.prepare(
    `UPDATE players SET retired=1 WHERE retired=0
     AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL)`,
  ).run();
  const base = JSON.parse(
    String(db.prepare("SELECT player FROM club_roster WHERE role='batter' LIMIT 1").get()!.player),
  );
  const candidates = Array.from({ length: 12 }, (_, index) =>
    unsignedBatter(db, `Style Prospect ${index}`),
  ).sort();
  const powerIds = new Set(candidates.slice(-3));
  for (const [index, id] of candidates.entries()) {
    const power = powerIds.has(id);
    db.prepare('UPDATE players SET player=? WHERE id=?').run(
      JSON.stringify({
        ...base,
        id,
        age: 20,
        name: `Style Prospect ${index}`,
        firstName: `Style ${index}`,
        lastName: 'Prospect',
        position: 'DH',
        battingProfile: { contact: power ? -4 / 15 : 0, power: Number(power) },
        traits: { ...base.traits, reads: 0 },
      }),
      id,
    );
  }
  db.prepare("UPDATE teams SET style=? WHERE id='north-1'").run(style);
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  let choice: string | undefined;
  for (let index = 0; index < 30 && !choice; index++) {
    step(db, 30_000);
    const row = db
      .prepare("SELECT player_id FROM offseason_proposals WHERE team_id='north-1' LIMIT 1")
      .get();
    if (row) choice = String(row.player_id);
  }
  for (const roundNumber of [1, 2, 3]) round(db, 30_000 * roundNumber);
  const signed = candidates.filter((id) =>
    db
      .prepare(
        "SELECT 1 FROM player_memberships WHERE player_id=? AND team_id='north-1' AND ended_at IS NULL",
      )
      .get(id),
  );
  const frozen = db
    .prepare("SELECT data FROM offseason_tick_clubs WHERE team_id='north-1' AND tick_id=1")
    .get();
  expect(JSON.parse(String(frozen?.data)).effectiveFrontOffice.valueEfficiencyWeight).toBe(0);
  return { choice, powerIds, signed };
}

function firstPitcherOffer(style: 'balanced' | 'strikeout', seed: number) {
  using db = createMarketFixture(undefined, seed);
  db.exec('DELETE FROM club_farm_links');
  const vacancies = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='pitcher' AND ended_at IS NULL ORDER BY slot DESC LIMIT 3",
    )
    .all();
  for (const { player_id } of vacancies) {
    associatePlayer(db, String(player_id), null);
    db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player_id);
  }
  db.prepare(
    `UPDATE players SET retired=1 WHERE retired=0
     AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL)`,
  ).run();
  const base = JSON.parse(
    String(db.prepare("SELECT player FROM club_roster WHERE role='pitcher' LIMIT 1").get()!.player),
  );
  const candidates = Array.from({ length: 12 }, (_, index) =>
    draftPlayer(db, { role: 'pitcher', firstName: `Strikeout ${index}`, lastName: 'Prospect' }),
  )
    .map(({ id }) => id)
    .sort();
  const strikeoutIds = new Set(candidates.slice(-3));
  for (const [index, id] of candidates.entries()) {
    const strikeout = strikeoutIds.has(id);
    db.prepare('UPDATE players SET player=? WHERE id=?').run(
      JSON.stringify({
        ...base,
        id,
        age: 20,
        name: `Strikeout ${index} Prospect`,
        firstName: `Strikeout ${index}`,
        lastName: 'Prospect',
        pitchingProfile: {
          ...base.pitchingProfile,
          command: strikeout ? -1 : 0,
          whiff: strikeout ? 1 : 0,
          groundBallTendency: 0,
        },
      }),
      id,
    );
    db.prepare('UPDATE player_readiness SET potential=0,readiness=0,peak=0 WHERE player_id=?').run(
      id,
    );
    preferences(db, id, 0);
  }
  db.prepare("UPDATE teams SET style=? WHERE id='north-1'").run(style);
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  let choice: string | undefined;
  for (let index = 0; index < 30 && !choice; index++) {
    step(db, 30_000);
    const row = db
      .prepare("SELECT player_id FROM offseason_proposals WHERE team_id='north-1' LIMIT 1")
      .get();
    if (row) choice = String(row.player_id);
  }
  for (const roundNumber of [1, 2, 3]) round(db, 30_000 * roundNumber);
  const signed = candidates.filter((id) =>
    db
      .prepare(
        "SELECT 1 FROM player_memberships WHERE player_id=? AND team_id='north-1' AND ended_at IS NULL",
      )
      .get(id),
  );
  const frozen = db
    .prepare("SELECT data FROM offseason_tick_clubs WHERE team_id='north-1' AND tick_id=1")
    .get();
  expect(JSON.parse(String(frozen?.data)).effectiveFrontOffice.valueEfficiencyWeight).toBe(0);
  return { choice, strikeoutIds, signed };
}

it('fills the open roster with matching prospects for a neutral front office across seeds', () => {
  for (const seed of [71, 83, 97]) {
    const balanced = firstOffer('balanced', seed);
    const power = firstOffer('power', seed);
    expect(balanced.choice).toBeDefined();
    expect(power.powerIds.has(power.choice!)).toBe(true);
    expect(balanced.powerIds.has(balanced.choice!)).toBe(false);
    expect(power.signed).toHaveLength(3);
    expect(power.signed.every((id) => power.powerIds.has(id))).toBe(true);
    expect(balanced.signed).toHaveLength(3);
    expect(balanced.signed.some((id) => balanced.powerIds.has(id))).toBe(false);
  }
});

it('fills pitcher vacancies with whiff prospects for a strikeout club across seeds', () => {
  for (const seed of [71, 83, 97]) {
    const balanced = firstPitcherOffer('balanced', seed);
    const strikeout = firstPitcherOffer('strikeout', seed);
    expect(balanced.choice).toBeDefined();
    expect(strikeout.strikeoutIds.has(strikeout.choice!)).toBe(true);
    expect(balanced.strikeoutIds.has(balanced.choice!)).toBe(false);
    expect(strikeout.signed).toHaveLength(3);
    expect(strikeout.signed.every((id) => strikeout.strikeoutIds.has(id))).toBe(true);
    expect(balanced.signed).toHaveLength(3);
    expect(balanced.signed.some((id) => balanced.strikeoutIds.has(id))).toBe(false);
  }
});
