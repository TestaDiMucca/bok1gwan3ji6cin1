import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { readScrubPool, freezeScrubGame } from './freeze.ts';

function seedPool(db: ReturnType<typeof openLeagueDatabase>, count: number) {
  const source = generateRoster({ teamId: 'scrub-world', seed: 12, style: 'balanced' });
  for (let i = 0; i < count; i++) {
    const role = i % 2 ? 'batter' : 'pitcher';
    const original =
      role === 'batter'
        ? source.lineup[i % source.lineup.length]
        : source.rotation[i % source.rotation.length];
    const profile = { ...original, id: `person-${i}` };
    db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
      profile.id,
      role,
      JSON.stringify(profile),
    );
    initializeReadiness(db, profile.id);
  }
}

it('reads only healthy, active unsigned people in this world and does not advance an unsigned injury', () => {
  using db = openLeagueDatabase();
  seedPool(db, 22);
  db.exec(
    "INSERT INTO leagues(id,name) VALUES('l','L'); INSERT INTO divisions VALUES('d','l','D',1);     INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style) VALUES('t','d',1,'T','C','TT','balanced');",
  );
  db.prepare(
    "INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES('person-0','t','pitcher',1)",
  ).run();
  db.prepare("UPDATE players SET retired=1 WHERE id='person-1'").run();
  db.prepare(
    "INSERT INTO player_injuries(club_id,player_id,after_completed,games_out) VALUES(NULL,'person-2',0,3)",
  ).run();
  const injury = db.prepare('SELECT * FROM player_injuries').all();
  const eligible = readScrubPool(db);
  expect(eligible).toHaveLength(19);
  expect(eligible.map(({ profile }) => profile.id)).not.toContain('person-0');
  expect(eligible.map(({ profile }) => profile.id)).not.toContain('person-1');
  expect(eligible.map(({ profile }) => profile.id)).not.toContain('person-2');
  using other = openLeagueDatabase();
  expect(readScrubPool(other)).toEqual([]);
  expect(db.prepare('SELECT * FROM player_injuries').all()).toEqual(injury);
});

it('freezes projected skills, policy and modifier once without creating clubs, memberships or histories', () => {
  using db = openLeagueDatabase();
  seedPool(db, 25);
  db.exec('UPDATE player_readiness SET readiness=-0.2,peak=0');
  const before = db.prepare('SELECT * FROM players ORDER BY id').all();
  const ready = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
  const frozen = freezeScrubGame(db, 81)!;
  expect(frozen.tuning.injuries).toBeUndefined();
  expect(frozen.fixture.differentiation).toEqual({ modifiers: false, quirks: true });
  expect(frozen.fixture.differentiationPolicy?.id).toBeDefined();
  expect(
    Object.values(frozen.readiness!.players).every((entry) => entry.competition === 'scrub'),
  ).toBe(true);
  expect(frozen.readiness?.policyVersion).toBe(1);
  expect(freezeScrubGame(db, 81)).toEqual(frozen);
  const playback = createPlayback(frozen);
  for (let i = 0; i < 30; i++) playback.advance();
  const saved = playback.snapshot();
  const restored = createPlayback(JSON.parse(JSON.stringify(frozen)));
  for (let i = 0; i < 30; i++) restored.advance();
  expect(restored.snapshot()).toEqual(saved);
  expect(db.prepare('SELECT * FROM players ORDER BY id').all()).toEqual(before);
  expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(ready);
  for (const table of [
    'teams',
    'player_memberships',
    'league_game_runs',
    'league_game_results',
    'scouting_evaluations',
    'notable_game_tracking',
  ])
    expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(0);
  // Later memberships or state changes cannot alter an already frozen appearance.
  db.exec('UPDATE player_readiness SET readiness=0.1,peak=0.1');
  expect(createPlayback(JSON.parse(JSON.stringify(frozen))).snapshot()).toEqual(
    createPlayback(frozen).snapshot(),
  );
});
