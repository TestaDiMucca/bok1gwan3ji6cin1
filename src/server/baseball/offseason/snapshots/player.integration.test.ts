import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { offseasonSnapshotSchema } from '#server/infrastructure/storage/schema/offseason/snapshot-schema';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { readScoutingReport } from '#server/baseball/league/scouting/repository';
import { freezePlayerSnapshot } from './player.ts';
import {
  latestCompletedEvidence,
  materializeFrozenEvidence,
  type FrozenEvidenceSource,
} from './evidence.ts';
import { beginTick } from '#server/baseball/offseason/market/capture';
import { collectClub } from '#server/baseball/offseason/market/proposals';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { associatePlayer } from '#server/baseball/players/memberships';
import type { TickClub } from '#server/baseball/offseason/market/models';

function setup() {
  const db = openLeagueDatabase();
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='offseason_player_snapshots'").get())
    db.exec(offseasonSnapshotSchema);
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  const row = db
    .prepare("SELECT id,player FROM players WHERE role='batter' ORDER BY id LIMIT 1")
    .get()!;
  const team = String(db.prepare('SELECT id FROM teams ORDER BY id LIMIT 1').get()!.id);
  return { db, id: String(row.id), base: JSON.parse(String(row.player)), team };
}

function report(
  db: DatabaseSync,
  seasonId: string,
  playerId: string,
  at: number,
  complete: boolean,
  classification: string,
) {
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE season_id=? ORDER BY slate,slot LIMIT 1')
    .get(seasonId)!;
  const profile = JSON.parse(
    String(db.prepare('SELECT player FROM players WHERE id=?').get(playerId)!.player),
  );
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...exhibitionFixture.away,
      lineup: [{ ...profile, position: 'CF' as const }, ...exhibitionFixture.away.lineup.slice(1)],
    },
  };
  const box = createScorecard(fixture, 4).boxScore();
  const away = {
    ...box.away,
    batting: box.away.batting.map((line) =>
      line.playerId === playerId ? { ...line, atBats: 4, hits: 1 } : line,
    ),
    details: {
      ...box.away.details!,
      batting: {
        ...box.away.details!.batting,
        [playerId]: {
          doubles: 0,
          triples: 0,
          homeRuns: 0,
          totalBases: 1,
          plateAppearances: 4,
          hitByPitch: 0,
          sacrificeFlies: 0,
          sacrificeBunts: 0,
          stolenBases: 0,
          caughtStealing: 0,
        },
      },
    },
  };
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)`,
  ).run(game.id, JSON.stringify({ fixture, engine: 8 }));
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,?,?,'{}')",
  ).run(game.id, at, JSON.stringify({ ...box, away }));
  db.prepare('UPDATE seasons SET classification=? WHERE id=?').run(classification, seasonId);
  const league = String(
    db.prepare('SELECT league_id FROM seasons WHERE id=?').get(seasonId)!.league_id,
  );
  const category = { status: 'insufficient' };
  const publicReport = {
    seasonId,
    leagueId: league,
    games: 1,
    updatedAt: at,
    total: category,
    batting: category,
    pitching: category,
    fielding: category,
  };
  const privateValue = {
    version: 'fixture-v1',
    battingWAR: -1.25,
    fieldingWAR: 0,
    pitchingWAR: 0,
    totalWAR: -1.25,
    worthScore: 0,
    potential: 88,
  };
  db.prepare(
    'INSERT INTO scouting_evaluations(season_id,league_id,player_id,games,model_version,public_report,private_evaluation) VALUES(?,?,?,1,?,?,?)',
  ).run(
    seasonId,
    league,
    playerId,
    'fixture-v1',
    JSON.stringify(publicReport),
    JSON.stringify(privateValue),
  );
  if (complete)
    db.prepare("DELETE FROM scheduled_games WHERE season_id=? AND phase='regular' AND id<>?").run(
      seasonId,
      game.id,
    );
  return String(game.id);
}

it('freezes native state, copied current abilities and destination affinity without pricing or mutating the person', () => {
  const f = setup();
  using db = f.db;
  db.prepare('UPDATE player_readiness SET potential=1,readiness=-0.4,peak=0 WHERE player_id=?').run(
    f.id,
  );
  const snapshot = freezePlayerSnapshot(db, 'round-1', f.id, f.team);
  expect(snapshot.base).toEqual(f.base);
  expect(snapshot.projected.battingProfile!.contact).toBeCloseTo(
    Math.max(-1, f.base.battingProfile.contact - 0.4),
  );
  expect(snapshot.readiness).toMatchObject({ potential: 1, readiness: -0.4, peak: 0 });
  expect(snapshot.evidence).toBeNull();
  expect(snapshot.affinity.city?.id).toBe(
    String(db.prepare('SELECT city_id FROM teams WHERE id=?').get(f.team)!.city_id),
  );
  db.prepare(
    'UPDATE player_readiness SET readiness=0.1,peak=0.1,revision=revision+1 WHERE player_id=?',
  ).run(f.id);
  expect(freezePlayerSnapshot(db, 'round-1', f.id, f.team)).toEqual(snapshot);
  expect(freezePlayerSnapshot(db, 'round-2', f.id, f.team).readiness?.readiness).toBe(0.1);
  const other = String(db.prepare('SELECT id FROM teams WHERE id<>? LIMIT 1').get(f.team)!.id);
  expect(freezePlayerSnapshot(db, 'round-1', f.id, other).teamId).toBe(other);
  expect(
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(f.id)!.player)),
  ).toEqual(f.base);
});

it('selects the latest completed regular report, preserves signed private evidence and source coverage, and ignores an unfinished league', () => {
  const f = setup();
  using db = f.db;
  report(db, 'continental-1', f.id, 100, true, 'sun');
  const pending = report(db, 'coastal-1', f.id, 200, false, 'moon');
  const first = freezePlayerSnapshot(db, 'round-1', f.id, f.team);
  expect(first.evidence).toMatchObject({
    seasonId: 'continental-1',
    classification: 'sun',
    modelVersion: 'fixture-v1',
    valuation: { battingWAR: -1.25, totalWAR: -1.25, worthScore: 0, potential: 88 },
    sample: { plateAppearances: 4 },
  });
  db.prepare(
    "DELETE FROM scheduled_games WHERE season_id='coastal-1' AND phase='regular' AND id<>?",
  ).run(pending);
  const second = freezePlayerSnapshot(db, 'round-2', f.id, f.team);
  expect(second.evidence).toMatchObject({
    seasonId: 'coastal-1',
    classification: 'moon',
    sample: { plateAppearances: 4 },
  });
  expect(freezePlayerSnapshot(db, 'round-1', f.id, f.team)).toEqual(first);
  const publicReport = JSON.stringify(readScoutingReport(db, 'coastal', f.id, 1));
  expect(publicReport).not.toContain('worthScore');
  expect(publicReport).not.toContain('WAR');
  expect(publicReport).not.toContain('potential');
});

it('freezes the report source and payload before collection when another league finishes or a report changes', () => {
  const f = setup();
  using db = f.db;
  report(db, 'continental-1', f.id, 100, true, 'sun');
  const pending = report(db, 'coastal-1', f.id, 200, false, 'moon');
  db.prepare(
    "UPDATE player_contracts SET status='expired' WHERE player_id=? AND status='active'",
  ).run(f.id);
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL').run(
    f.id,
  );
  const champion = String(
    db.prepare("SELECT team_id FROM season_clubs WHERE season_id='continental-1' LIMIT 1").get()!
      .team_id,
  );
  const reserve = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL LIMIT 1",
    )
    .get(champion)!;
  associatePlayer(db, String(reserve.player_id), null);
  db.exec('DELETE FROM club_farm_links');
  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]',?)",
  ).run(champion);
  inTransaction(db, () => {
    openOffseason(db, 'continental-1', 1000);
    db.exec("UPDATE offseason_windows SET phase='market'");
    beginTick(db, 31000);
  });
  const saved = db
    .prepare('SELECT tick_id,evidence FROM offseason_tick_players WHERE player_id=?')
    .get(f.id)!;
  const source = JSON.parse(String(saved.evidence)) as FrozenEvidenceSource;
  expect(source.seasonId).toBe('continental-1');
  expect(source).not.toHaveProperty('sample');
  db.exec(
    "UPDATE scouting_evaluations SET private_evaluation=json_set(private_evaluation,'$.battingWAR',999),public_report=json_set(public_report,'$.updatedAt',999) WHERE season_id='continental-1'",
  );
  db.prepare(
    "DELETE FROM scheduled_games WHERE season_id='coastal-1' AND phase='regular' AND id<>?",
  ).run(pending);
  expect(latestCompletedEvidence(db, f.id)?.seasonId).toBe('coastal-1');
  expect(materializeFrozenEvidence(db, f.id, source)).toMatchObject({
    seasonId: 'continental-1',
    valuation: { battingWAR: -1.25 },
    report: { updatedAt: 100 },
    sample: { plateAppearances: 4 },
  });
  const club = db
    .prepare('SELECT * FROM offseason_tick_clubs WHERE tick_id=? ORDER BY team_id LIMIT 1')
    .get(saved.tick_id) as unknown as TickClub;
  inTransaction(db, () => collectClub(db, club));
  const collected = JSON.parse(
    String(
      db
        .prepare('SELECT evidence FROM offseason_tick_players WHERE tick_id=? AND player_id=?')
        .get(saved.tick_id, f.id)!.evidence,
    ),
  );
  expect(collected).toMatchObject({
    seasonId: 'continental-1',
    valuation: { battingWAR: -1.25 },
    sample: { plateAppearances: 4 },
  });
});
