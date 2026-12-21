import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeInterleague, initializeLeague } from '#server/baseball/league/repository';
import { publishDraft, readDraft } from '#server/application/management/leagues/drafts';
import { complete, fixture } from '#server/baseball/offseason/market/tests/market-fixture';
import { readRetractableSeason, retractSeason } from './retraction.ts';

const now = Date.parse('2027-01-15T12:00:00Z');

it('returns an unstarted publication to its retained draft without changing people or guarantees', () => {
  using db = fixture();
  db.exec('PRAGMA foreign_keys=ON');
  const player = db.prepare('SELECT id FROM players LIMIT 1').get()!.id;
  db.prepare('INSERT INTO player_injuries(player_id,after_completed,games_out) VALUES(?,0,5)').run(
    player,
  );
  const retained = [
    'players',
    'player_memberships',
    'player_contracts',
    'player_readiness',
    'player_injuries',
    'teams',
    'leagues',
  ];
  const before = retained.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const draft = readDraft(db, 'continental');
  expect(readRetractableSeason(db, 'continental')).toMatchObject({
    seasonId: 'continental-1',
    season: 1,
    partnerSeasonId: null,
  });
  retractSeason(db, 'continental', 'continental-1', now);
  expect(
    retained.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
  ).toEqual(before);
  expect(readDraft(db, 'continental')).toEqual({ ...draft, revision: draft.revision + 1 });
  expect(db.prepare('SELECT * FROM scheduled_games').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM club_season_ordinals').all()).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(() => publishDraft(db, 'continental', draft.revision, undefined, now)).toThrow('changed');
  publishDraft(db, 'continental', draft.revision + 1, undefined, now);
  expect(readRetractableSeason(db, 'continental')?.seasonId).toBe('continental-1');
  expect(db.prepare('SELECT min(ordinal) AS n FROM club_season_ordinals').get()!.n).toBe(1);
});

it('rejects frozen warmups even before the first recorded pitch, including either partner', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 25, preset: 'full' });
  const game = db
    .prepare("SELECT id FROM scheduled_games WHERE season_id='coastal-1' LIMIT 1")
    .get()!;
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors,stage)
    VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0,'warming')`,
  ).run(game.id);
  expect(readRetractableSeason(db, 'continental')).toBeNull();
  expect(readRetractableSeason(db, 'coastal')).toBeNull();
  const draft = readDraft(db, 'continental');
  expect(() => retractSeason(db, 'continental', 'continental-1', now)).toThrow('before any game');
  expect(readDraft(db, 'continental')).toEqual(draft);
});

it('retracts both reciprocal calendars and invalidates both drafts atomically', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 26, preset: 'full' });
  db.exec('PRAGMA foreign_keys=ON');
  expect(readRetractableSeason(db, 'continental')).toMatchObject({ partnerLeagueId: 'coastal' });
  retractSeason(db, 'continental', 'continental-1', now);
  expect(db.prepare('SELECT * FROM seasons').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM scheduled_games').all()).toEqual([]);
  expect(readDraft(db, 'continental').revision).toBe(1);
  expect(readDraft(db, 'coastal').revision).toBe(1);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('restores only the prior completed offseason and preserves its credits and ordinal', () => {
  using db = fixture();
  // This fixture skips the market; keep its guarantees valid for the next season.
  db.prepare('UPDATE player_contracts SET seasons=5').run();
  complete(db, 'continental', now);
  db.exec("UPDATE offseason_windows SET phase='ready',round=12 WHERE season_id='continental-1'");
  const draft = readDraft(db, 'continental');
  publishDraft(db, 'continental', draft.revision, undefined, now);
  expect(
    db.prepare("SELECT phase FROM offseason_windows WHERE season_id='continental-1'").get()!.phase,
  ).toBe('published');
  const credits = db.prepare('SELECT * FROM contract_season_credits').all();
  const previousOrdinals = db
    .prepare("SELECT * FROM club_season_ordinals WHERE season_id='continental-1'")
    .all();
  expect(() => retractSeason(db, 'continental', 'continental-1', now)).toThrow();
  retractSeason(db, 'continental', 'continental-2', now);
  expect(
    db
      .prepare("SELECT phase,round,next_due FROM offseason_windows WHERE season_id='continental-1'")
      .get(),
  ).toEqual({ phase: 'ready', round: 12, next_due: null });
  expect(db.prepare('SELECT * FROM contract_season_credits').all()).toEqual(credits);
  expect(db.prepare('SELECT * FROM club_season_ordinals').all()).toEqual(previousOrdinals);
});

it.each(['started', 'credited', 'later ordinal'])(
  'rejects durable %s evidence even without runs',
  (evidence) => {
    using db = fixture();
    if (evidence === 'started') db.exec('UPDATE seasons SET started_at=1');
    if (evidence === 'credited') {
      const contract = db.prepare('SELECT id FROM player_contracts LIMIT 1').get()!;
      db.prepare("INSERT INTO contract_season_credits VALUES(?,'continental-1',1)").run(
        contract.id,
      );
    }
    if (evidence === 'later ordinal') {
      db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      VALUES('other','continental',2,1,'short','{}','standard-v1');
      INSERT INTO club_season_ordinals SELECT team_id,'other',ordinal+1 FROM club_season_ordinals`);
    }
    expect(readRetractableSeason(db, 'continental')).toBeNull();
    expect(() => retractSeason(db, 'continental', 'continental-1', now)).toThrow();
  },
);

it('rolls back all changes on a deletion failure inside a caller transaction', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 23, preset: 'short' });
  db.exec(`CREATE TRIGGER prevent_retraction BEFORE DELETE ON seasons BEGIN SELECT RAISE(ABORT,'blocked'); END;
    BEGIN IMMEDIATE`);
  const draft = readDraft(db, 'continental');
  expect(() => retractSeason(db, 'continental', 'continental-1', now)).toThrow('blocked');
  expect(db.isTransaction).toBe(true);
  expect(readDraft(db, 'continental')).toEqual(draft);
  expect(readRetractableSeason(db, 'continental')).not.toBeNull();
  expect(db.prepare('SELECT count(*) AS n FROM scheduled_games').get()!.n).toBeGreaterThan(0);
  db.exec('ROLLBACK');
});
