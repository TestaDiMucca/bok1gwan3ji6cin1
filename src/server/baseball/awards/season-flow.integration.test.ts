import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { previewCreation } from '#server/application/management/creation/generation';
import { storeCreation } from '#server/application/management/creation/repository';
import { completeCreation } from '#server/application/management/creation/completion';
import { publishDraft, readDraft } from '#server/application/management/leagues/drafts';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { awardGroups } from './history.ts';
import {
  advanceAwardClocks,
  freezeAwardClocks,
  readAwardEffect,
  resetAwards,
} from './modifiers.ts';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { resetOffseason } from '#server/baseball/offseason/windows/maintenance';
import { championshipMvp } from './championship.ts';
import { seasonScoutingInputs } from '#server/baseball/league/scouting/season-inputs';

it('commits awards from a played championship before opening the market', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-awards-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    db.exec("UPDATE world_cities SET host_override='topLevel'");
    const config = previewCreation(db, {
      id: 'isles',
      seed: 93,
      template: 'isles',
      name: 'Isles',
      classification: 'moon',
    });
    const creation = storeCreation(db, 'isles', 0, {
      ...config,
      season: { ...config.season, preset: 'short' },
    });
    const league = completeCreation(db, creation.id, {
      revision: creation.revision,
      configuration: creation.configuration,
    });
    const draft = readDraft(db, league.id);
    publishDraft(db, league.id, draft.revision, undefined);
    const season = readSeason(db, league.id)!;
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: league.id,
      limit: { kind: 'complete-season' },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const run = db.prepare('SELECT status,reason FROM award_runs WHERE season_id=?').get(season.id);
    expect(run).toMatchObject({ status: 'complete', reason: null });
    expect(
      db.prepare('SELECT closed FROM award_roster_tracking WHERE season_id=?').get(season.id)
        ?.closed,
    ).toBe(1);
    const champion = String(
      db.prepare('SELECT champion_team_id FROM season_playoffs WHERE season_id=?').get(season.id)!
        .champion_team_id,
    );
    const awards = db
      .prepare('SELECT category,recipient_id,reason FROM season_awards WHERE season_id=?')
      .all(season.id);
    expect(awards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'leagueTrophy', recipient_id: champion }),
        expect.objectContaining({
          category: 'championshipMvp',
          recipient_id: expect.any(String),
          reason: null,
        }),
        expect.objectContaining({ category: 'mvp', recipient_id: expect.any(String) }),
        expect.objectContaining({ category: 'rookie', recipient_id: expect.any(String) }),
        expect.objectContaining({
          category: 'mostImproved',
          recipient_id: null,
          reason: expect.any(String),
        }),
      ]),
    );
    const winner = awards.find((a) => a.category === 'championshipMvp')!;
    const player = String(winner.recipient_id);
    expect(
      championshipMvp(db, season.id, champion, seasonScoutingInputs(db, season.id)),
    ).toMatchObject({ category: 'championshipMvp', playerId: player });
    const evidence = JSON.parse(
      String(
        db
          .prepare(
            "SELECT evidence FROM season_awards WHERE season_id=? AND category='championshipMvp'",
          )
          .get(season.id)!.evidence,
      ),
    ) as { gameIds: string[] };
    expect(evidence.gameIds.length).toBeGreaterThanOrEqual(2);
    expect(evidence.gameIds.every((id) => id.includes('postseason-final'))).toBe(true);
    expect(awardGroups(db, 'player', [player])[player]?.length).toBeGreaterThan(0);
    expect(readAwardEffect(db, player).salaryShare).toBe(0.03);
    expect(freezeAwardClocks(db, [champion])).toEqual([]);
    const game = String(
      db
        .prepare(
          "SELECT id FROM scheduled_games WHERE season_id=? AND playoff_series='final' ORDER BY playoff_game LIMIT 1",
        )
        .get(season.id)!.id,
    );
    // Replay a frozen clock against a committed game to exercise receipt idempotency.
    db.prepare(
      "UPDATE league_game_runs SET inputs=json_set(inputs,'$.awardClocks',json(?)) WHERE game_id=?",
    ).run(JSON.stringify([{ playerId: player, seasonId: season.id }]), game);
    inTransaction(db, () => {
      advanceAwardClocks(db, game);
      advanceAwardClocks(db, game);
    });
    const receipt = db
      .prepare('SELECT innings FROM award_modifier_games WHERE game_id=?')
      .get(game)!;
    expect(Number(receipt.innings)).toBeGreaterThan(0);
    expect(
      db
        .prepare('SELECT remaining_innings FROM award_modifiers WHERE player_id=? AND season_id=?')
        .get(player, season.id)?.remaining_innings,
    ).toBe(9 - Number(receipt.innings));
    expect(
      db.prepare('SELECT count(*) AS n FROM award_modifier_games WHERE game_id=?').get(game)?.n,
    ).toBe(1);
    db.prepare(
      'INSERT INTO players(id,role,player) SELECT ?,role,player FROM players WHERE id=?',
    ).run('late-arrival', player);
    const role = String(
      db.prepare('SELECT role FROM players WHERE id=?').get('late-arrival')!.role,
    );
    db.prepare(
      'INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,?,1000)',
    ).run('late-arrival', champion, role);
    expect(
      db
        .prepare('SELECT 1 FROM award_roster_members WHERE season_id=? AND player_id=?')
        .get(season.id, 'late-arrival'),
    ).toBeUndefined();
    inTransaction(db, () => {
      resetAwards(db, [season.id]);
      resetOffseason(db, [season.id], Date.now());
    });
    expect(
      db.prepare('SELECT 1 FROM season_awards WHERE season_id=?').get(season.id),
    ).toBeUndefined();
    openOffseason(db, season.id, Date.now());
    expect(
      db.prepare('SELECT status FROM award_runs WHERE season_id=?').get(season.id)?.status,
    ).toBe('complete');
    db.prepare(
      `UPDATE league_game_runs SET snapshot=json_set(snapshot,'$.result.forfeit',json(?))
      WHERE game_id IN (SELECT id FROM scheduled_games WHERE season_id=? AND playoff_series='final')`,
    ).run(JSON.stringify({ stage: 'pregame' }), season.id);
    expect(championshipMvp(db, season.id, champion, [])).toMatchObject({
      category: 'championshipMvp',
      reason: expect.any(String),
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120000);
