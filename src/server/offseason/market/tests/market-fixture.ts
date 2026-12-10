import type { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase, inTransaction } from '#server/storage/database';
import { initializeLeague } from '#server/league/repository';
import { openOffseason } from '#server/offseason/windows/repository';
import { applyOffseasonWrite } from '../repository.ts';
import { marketPolicy } from '#data/offseason/market-policy';
import { createPreferences } from '#server/offseason/evaluation/preferences';
import type { PlayerPreferences } from '#server/offseason/evaluation/models';
import { draftPlayer } from '#server/management/players/player-directory';

export function fixture(directory?: string) {
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 71, preset: 'short' });
  return db;
}
export function complete(db: DatabaseSync, league = 'continental', now = 0) {
  const season = db
    .prepare('SELECT id FROM seasons WHERE league_id=? ORDER BY number DESC LIMIT 1')
    .get(league)!;
  const team = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 1')
    .get(season.id)!;
  db.prepare("INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)").run(
    season.id,
    team.team_id,
  );
  inTransaction(db, () => openOffseason(db, String(season.id), now));
  return String(season.id);
}
export function step(db: DatabaseSync, now: number) {
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now }));
}
export function round(db: DatabaseSync, now: number) {
  step(db, now);
  for (let i = 0; i < 1000; i++) {
    if (
      db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick === null
    )
      return;
    step(db, now);
  }
  throw new Error('The market round did not finish in bounded steps.');
}
export function preferences(
  db: DatabaseSync,
  id: string,
  minimumSalaryFactor: number,
  weights: Partial<PlayerPreferences> = {},
) {
  const value = { ...createPreferences(id, 0), ...weights, minimumSalaryFactor };
  db.prepare(
    `INSERT INTO player_market_preferences(player_id,policy_version,preferences) VALUES(?,?,?)
    ON CONFLICT(player_id) DO UPDATE SET policy_version=excluded.policy_version,preferences=excluded.preferences`,
  ).run(id, marketPolicy.version, JSON.stringify(value));
}
export function unsignedBatter(db: DatabaseSync, name: string) {
  const person = draftPlayer(db, { role: 'batter', firstName: name, lastName: 'Unsigned' });
  const base = JSON.parse(
    String(
      db.prepare("SELECT player FROM club_roster WHERE role='batter' ORDER BY id LIMIT 1").get()!
        .player,
    ),
  );
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({
      ...base,
      id: person.id,
      name: `${name} Unsigned`,
      firstName: name,
      lastName: 'Unsigned',
    }),
    person.id,
  );
  db.prepare('UPDATE player_readiness SET potential=0,readiness=0,peak=0 WHERE player_id=?').run(
    person.id,
  );
  preferences(db, person.id, 0);
  return person.id;
}
