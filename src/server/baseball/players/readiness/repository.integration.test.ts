import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { startGameWrite, resultWrite } from '#server/baseball/league/history/game-checkpoints';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { generateRoster } from '#server/world/seeding/players/roster';
import { insertRosterPlayers } from '#server/world/seeding/players/store-roster';
import {
  initializeReadiness,
  readReadiness,
  projectRoster,
  readinessPlayers,
} from './repository.ts';
import { advanceReadiness } from './policy.ts';
import { actualExposures } from './exposure.ts';
import { ageModifier } from '#server/baseball/players/time/projection';
import { coachRecovery } from '#server/baseball/coaching/recovery';
import { quirkStrength } from '#simulation/differentiation/quirks';

it('initializes class readiness through roster storage without altering raw profiles or generation streams', () => {
  const roster = generateRoster({ teamId: 'stable', seed: 12, style: 'balanced' });
  const snapshots = [];
  for (const classification of ['sun', 'earth', 'moon']) {
    using db = openLeagueDatabase();
    db.prepare('INSERT INTO leagues(id,name,classification) VALUES(?,?,?)').run(
      'l',
      'L',
      classification,
    );
    db.exec(
      "INSERT INTO divisions VALUES('d','l','D',1); INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style) VALUES('stable','d',1,'T','C','TT','balanced')",
    );
    insertRosterPlayers(db, 'stable', roster.lineup, roster.rotation, roster.bench, roster.bullpen);
    snapshots.push(
      db
        .prepare(
          `SELECT id,player FROM players WHERE id IN
        (SELECT player_id FROM player_memberships WHERE team_id='stable') ORDER BY id`,
        )
        .all(),
    );
    const state = readReadiness(db, roster.lineup[0].id)!;
    expect(state.readiness).toBe({ sun: 0, earth: -0.2, moon: -0.4 }[classification]);
    expect(state.peak).toBe(state.readiness);
    initializeReadiness(db, roster.lineup[0].id, 'sun');
    expect(readReadiness(db, roster.lineup[0].id)).toEqual(state);
  }
  expect(snapshots[1]).toEqual(snapshots[0]);
  expect(snapshots[2]).toEqual(snapshots[0]);
});

it('freezes club-owned context and projections before selection and commits latest-state progress once with the final', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-readiness-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 24, preset: 'short' });
    const season = readSeason(db)!;
    const fixture = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
      )
      .get() as unknown as Parameters<typeof freezeGame>[2];
    db.prepare(
      "UPDATE seasons SET classification='moon',rules=json_set(rules,'$.regulationInnings',1) WHERE id=?",
    ).run(season.id);
    season.rules = JSON.stringify({ ...JSON.parse(season.rules), regulationInnings: 1 });
    db.exec('UPDATE player_readiness SET readiness=-0.4,peak=-0.4');
    const frozen = freezeGame(db, new Map([[season.id, season]]), fixture, 1);
    const roster = readTeamRoster(db, fixture.awayId)!;
    const contexts = {};
    const projected = projectRoster(db, roster, season.id, contexts);
    expect(projected.lineup[0].battingProfile.contact).toBeCloseTo(
      Math.max(
        -1,
        Math.min(
          1,
          roster.lineup[0].battingProfile.contact -
            0.4 +
            ageModifier(roster.lineup[0].id, roster.lineup[0].age ?? 27, 'contact'),
        ),
      ),
    );
    expect(Object.values(frozen.readiness!.players).every((p) => p.competition === 'moon')).toBe(
      true,
    );
    const baseProfiles = db.prepare('SELECT id,player FROM players ORDER BY id').all();
    const playback = createPlayback({
      ...frozen,
      tuning: { ...frozen.tuning, injuries: undefined },
    });
    const writer = createWriteQueue(join(directory, 'world.sqlite'));
    try {
      await writer.write([startGameWrite(fixture.id, frozen, playback.snapshot())]);
      expect(db.prepare('SELECT class_locked FROM leagues').get()?.class_locked).toBe(1);
      while (playback.snapshot().status !== 'final') playback.advance();
      const snapshot = playback.snapshot();
      if (snapshot.status !== 'final') throw new Error('Expected final');
      const result = snapshot.result;
      const final = resultWrite(fixture.id, result, 10);
      const writes = [
        {
          sql: "UPDATE league_game_runs SET snapshot=?,status='final' WHERE game_id=?",
          values: [JSON.stringify(snapshot), fixture.id],
        },
        final,
        { readinessGameId: fixture.id },
      ];
      await expect(
        writer.write([...writes, { sql: 'INSERT INTO missing_table VALUES(1)', values: [] }]),
      ).rejects.toThrow();
      expect(db.prepare('SELECT * FROM readiness_sources').all()).toEqual([]);
      expect(db.prepare('SELECT * FROM league_game_results').all()).toEqual([]);
      // A different committed appearance after freeze must be retained by the writer.
      db.exec('UPDATE player_readiness SET readiness=-0.3,peak=0');
      const before = new Map(
        [...actualExposures(result)].map(([id]) => [id, readReadiness(db, id)!]),
      );
      await writer.write(writes);
      const after = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
      const coaching = coachRecovery(frozen, result);
      const players = readinessPlayers(frozen);
      const expanded = frozen.fixture.differentiation?.quirks
        ? frozen.tuning.v3?.newQuirks
        : undefined;
      for (const [id, exposure] of actualExposures(result)) {
        const context = frozen.readiness!.players[id];
        const expected = advanceReadiness(
          before.get(id)!,
          exposure,
          context.competition,
          context.traits,
          undefined,
          players.has(id) ? quirkStrength(players.get(id)!, 'diligence') : 0,
          expanded,
          coaching.get(id)?.kind === 'readiness' ? coaching.get(id)!.strength : 0,
        );
        expect(readReadiness(db, id)).toEqual({ ...expected, revision: expected.revision + 1 });
      }
      await writer.write([{ readinessGameId: fixture.id }]);
      expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(after);
      expect(db.prepare('SELECT id,player FROM players ORDER BY id').all()).toEqual(baseProfiles);
      expect(createPlayback(frozen).snapshot()).toEqual(
        createPlayback(JSON.parse(JSON.stringify(frozen))).snapshot(),
      );
    } finally {
      await writer.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('freezes interleague clubs at their own classes and locks both leagues at input commit', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  const home = readSeason(db)!;
  const away = readSeason(db, 'coastal')!;
  db.prepare("UPDATE seasons SET classification='moon' WHERE id=?").run(away.id);
  const awayClub = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' LIMIT 1",
      )
      .get()!.id,
  );
  const fixture = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase FROM scheduled_games WHERE season_id=? LIMIT 1`,
    )
    .get(home.id) as unknown as Parameters<typeof freezeGame>[2];
  db.prepare('UPDATE scheduled_games SET away_season_id=?,away_team_id=? WHERE id=?').run(
    away.id,
    awayClub,
    fixture.id,
  );
  const foreign = { ...fixture, awaySeasonId: away.id, awayId: awayClub };
  const frozen = freezeGame(
    db,
    new Map([
      [home.id, home],
      [away.id, away],
    ]),
    foreign,
    1,
  );
  for (const player of frozen.fixture.away.lineup)
    expect(frozen.readiness!.players[player.id].competition).toBe('moon');
  for (const player of frozen.fixture.home.lineup)
    expect(frozen.readiness!.players[player.id].competition).toBe('sun');
  const write = startGameWrite(fixture.id, frozen, createPlayback(frozen).snapshot());
  db.prepare(write.sql).run(...write.values);
  expect(db.prepare('SELECT DISTINCT class_locked FROM leagues').all()).toEqual([
    { class_locked: 1 },
  ]);
});

it('keeps unsigned defaults neutral, preserves preview identity potential, and caps replacement initialization', async () => {
  const { draftPlayer } = await import('#server/application/management/players/player-directory');
  const { previewBulkPlayers, saveBulkPlayers } =
    await import('#server/application/management/players/bulk-player-draft');
  using db = openLeagueDatabase();
  const unsigned = draftPlayer(db, { role: 'pitcher' });
  expect(readReadiness(db, unsigned.id)).toMatchObject({ readiness: 0, peak: 0 });
  const preview = previewBulkPlayers(db, '2');
  saveBulkPlayers(db, preview, 'test');
  const before = readReadiness(db, preview.players[0].id)!;
  saveBulkPlayers(db, preview, 'test');
  expect(readReadiness(db, preview.players[0].id)).toEqual(before);
  for (const [id, classification, expected] of [
    ['moon', 'moon', -0.5],
    ['earth', 'earth', -0.35],
  ] as const) {
    db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter','{}')").run(id);
    initializeReadiness(db, id, classification, true);
    expect(readReadiness(db, id)).toMatchObject({ readiness: expected, peak: expected });
    initializeReadiness(db, id, 'sun');
    expect(readReadiness(db, id)?.readiness).toBe(expected);
  }
});

it('does not train a completed legacy frozen source without the policy marker', async () => {
  const { applyGameReadiness } = await import('./repository.ts');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM scheduled_games LIMIT 1').get()!.id);
  const before = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES(?,'{}','{"result":{}}',0,'final',9,'away',0,0,0,0,0,0)`,
  ).run(id);
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,1,'{}','{}')",
  ).run(id);
  applyGameReadiness(db, id);
  expect(db.prepare('SELECT * FROM readiness_sources').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(before);
});
