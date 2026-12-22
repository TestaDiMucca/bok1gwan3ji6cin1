import { captureReseededBranding } from '#server/baseball/league/history/season-branding';
import { resetContractCredits } from '#server/baseball/offseason/finance/maintenance';
import { resetOffseason } from '#server/baseball/offseason/windows/maintenance';
import { resetAwards } from '#server/baseball/awards/modifiers';
import { resetPlayerDevelopment } from '#server/baseball/player-development/repository';
import {
  captureBranding,
  restoreBranding,
} from '#server/application/management/artwork/preserve-artwork';
import type { DatabaseSync } from 'node:sqlite';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leaguePresets, type SeasonPreset } from '#models/league/league';
import { provisionStandaloneLeague, readCurrentSeasons } from '#server/baseball/league/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid } from '#server/application/management/errors';
import { readClock } from '#server/baseball/league/clock-repository';
import { resetRecords } from '#server/baseball/records/store';
import { honorClock } from '#server/baseball/honors/clock';
import { resetDiscipline } from '#server/baseball/discipline/reset';
import { resetFarmDecisionReceipts } from '#server/baseball/farms/decisions/reset';
import { rebuildLeagueExtraStreaks } from '#server/baseball/league/streaks/current-extra';
import {
  fastForwardLeague,
  type LeaguePacing,
  type SimulationLimit,
} from '#server/baseball/league/running/slate-runner';

export async function resetCurrentSeasonsAndReplay(
  db: DatabaseSync,
  filename: string,
  now: number,
  pacing: Pick<LeaguePacing, 'slatePauseMs' | 'leaguePacing'> = { slatePauseMs: 0 },
) {
  const targets = replayTargets(db, now);
  const reset = resetCurrentSeasons(db, now);
  let replayTime = now;
  const replayNow = () => replayTime++;
  for (const target of targets) {
    await fastForwardLeague(db, filename, {
      leagueId: target.leagueId,
      limit: target.limit,
      signal: new AbortController().signal,
      slatePauseMs: pacing.slatePauseMs,
      leaguePacing: pacing.leaguePacing,
      now: replayNow,
    });
  }
  return reset;
}

export function resetCurrentSeasons(db: DatabaseSync, now: number, scope?: readonly string[]) {
  const seasons = readCurrentSeasons(db).filter(
    ({ schedulePublished, id }) => schedulePublished && (!scope || scope.includes(id)),
  );
  if (seasons.length === 0) conflict('There are no published seasons to reset.');
  const ids = seasons.map(({ id }) => id);
  if (seasons.some(({ partnerSeasonId }) => partnerSeasonId && !ids.includes(partnerSeasonId))) {
    conflict(
      'A current season shares games with an archived season. Reseed the leagues to clear both histories.',
    );
  }
  const placeholders = ids.map(() => '?').join(',');
  const games = `SELECT id FROM scheduled_games WHERE season_id IN (${placeholders}) OR away_season_id IN (${placeholders})`;
  const { engine, scorerVersion, tuningProfile } = currentSeasonEngine;
  return inTransaction(db, () => {
    db.prepare(
      'DELETE FROM umpire_round_pools WHERE season_id IN (SELECT value FROM json_each(?))',
    ).run(JSON.stringify(ids));
    resetDiscipline(db, ids);
    resetRecords(db);
    if (scope) {
      db.prepare(
        'DELETE FROM honor_scouting_reports WHERE season_id IN (SELECT value FROM json_each(?))',
      ).run(JSON.stringify(ids));
      db.prepare(
        'DELETE FROM honor_season_completions WHERE season_id IN (SELECT value FROM json_each(?))',
      ).run(JSON.stringify(ids));
      db.prepare(
        'DELETE FROM league_catch_up WHERE season_id IN (SELECT value FROM json_each(?))',
      ).run(JSON.stringify(ids));
      db.prepare(
        `DELETE FROM headline_announcements WHERE id IN (
        SELECT 'opening:' || value FROM json_each(?))`,
      ).run(JSON.stringify(ids));
      db.prepare(
        "DELETE FROM headlines WHERE kind<>'seasonPublished' AND season_id IN (SELECT value FROM json_each(?))",
      ).run(JSON.stringify(ids));
      db.prepare(
        'DELETE FROM headline_milestones WHERE season_id IN (SELECT value FROM json_each(?))',
      ).run(JSON.stringify(ids));
      db.prepare(
        `DELETE FROM league_game_metric_boundaries WHERE league_id IN
        (SELECT league_id FROM seasons WHERE id IN (SELECT value FROM json_each(?)) AND number<=league_game_metric_boundaries.season_number)`,
      ).run(JSON.stringify(ids));
      db.prepare(
        `DELETE FROM league_streak_boundaries WHERE league_id IN
        (SELECT league_id FROM seasons WHERE id IN (SELECT value FROM json_each(?)) AND number<=league_streak_boundaries.season_number)`,
      ).run(JSON.stringify(ids));
    } else
      db.exec(
        "UPDATE season_publication_requests SET state='cancelled',revision=revision+1 WHERE state IN ('queued','failed','catching-up'); UPDATE season_publication_targets SET active=0 WHERE request_id IN (SELECT id FROM season_publication_requests WHERE state='cancelled'); DELETE FROM league_catch_up;",
      );
    db.prepare(`DELETE FROM manager_strategy_receipts WHERE game_id IN (${games})`).run(
      ...ids,
      ...ids,
    );
    if (scope) {
      resetFarmDecisionReceipts(db, ids);
      db.prepare(`DELETE FROM in_season_roster_repairs WHERE game_id IN (${games})`).run(
        ...ids,
        ...ids,
      );
    }
    resetContractCredits(db, ids, Boolean(scope));
    resetAwards(db, ids);
    resetPlayerDevelopment(db, ids, Boolean(scope));
    db.prepare(`DELETE FROM all_star_games WHERE season_id IN (${placeholders})`).run(...ids);
    resetOffseason(db, ids, now, Boolean(scope));
    db.prepare(
      `DELETE FROM scouting_jobs WHERE season_id IN (${placeholders}) OR EXISTS(
      SELECT 1 FROM json_each(scouting_jobs.inputs,'$.gameIds') j WHERE j.value IN (${games})
    )`,
    ).run(...ids, ...ids, ...ids);
    db.prepare(`DELETE FROM scouting_evaluations WHERE season_id IN (${placeholders})`).run(...ids);
    for (const table of [
      'visual_player_stats',
      'stats_player_totals',
      'stats_team_totals',
      'stats_positions',
      'stats_fielding_totals',
      'park_team_stats',
      'park_player_stats',
      'park_pitcher_stats',
      'public_role_stats',
      'public_field_coverage',
      'manager_stats',
      'manager_working_plans',
    ])
      db.prepare(`DELETE FROM ${table} WHERE season_id IN (${placeholders})`).run(...ids);
    db.exec(
      'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1',
    );
    db.prepare(`DELETE FROM scouting_refreshes WHERE season_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM notable_plays WHERE game_id IN (${games})`).run(...ids, ...ids);
    db.prepare(`DELETE FROM notable_game_tracking WHERE game_id IN (${games})`).run(...ids, ...ids);
    if (scope) {
      // Injuries without a game have no season timestamp and may predate this season.
      db.prepare(`DELETE FROM player_injuries WHERE originating_game_id IN (${games})`).run(
        ...ids,
        ...ids,
      );
    } else {
      db.prepare(
        `DELETE FROM player_injuries WHERE originating_game_id IN (${games}) OR club_id IN (
        SELECT team_id FROM season_clubs WHERE season_id IN (${placeholders}))`,
      ).run(...ids, ...ids, ...ids);
    }
    for (const table of ['league_game_events', 'league_game_results', 'league_game_runs']) {
      db.prepare(`DELETE FROM ${table} WHERE game_id IN (${games})`).run(...ids, ...ids);
    }
    db.prepare(`DELETE FROM season_playoffs WHERE season_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM league_clock WHERE season_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM scheduled_games WHERE phase='postseason' AND id IN (${games})`).run(
      ...ids,
      ...ids,
    );
    db.prepare(
      `UPDATE seasons SET engine=?, scorer_version=?, tuning_profile=?, started_at=NULL,
      published_at=CASE WHEN scheduling_mode='constant' THEN ? ELSE published_at END WHERE id IN (${placeholders})`,
    ).run(engine, scorerVersion, tuningProfile, now, ...ids);
    if (scope) for (const { leagueId } of seasons) rebuildLeagueExtraStreaks(db, leagueId);
    return seasons.length;
  });
}

function replayTargets(db: DatabaseSync, now: number) {
  const seasons = readCurrentSeasons(db).filter(({ schedulePublished }) => schedulePublished);
  const grouped = new Set<string>();
  const targets: { leagueId: string; limit: SimulationLimit }[] = [];
  for (const season of seasons) {
    if (grouped.has(season.id)) continue;
    const partner = season.partnerSeasonId
      ? seasons.find(({ id }) => id === season.partnerSeasonId)
      : undefined;
    if (season.partnerSeasonId && (!partner || partner.partnerSeasonId !== season.id))
      conflict('The paired seasons do not reference each other.');
    const group = season.partnerSeasonId ? [season, partner!] : [season];
    for (const member of group) grouped.add(member.id);
    if (group.some(({ mode }) => mode !== season.mode))
      conflict('Paired seasons use different scheduling modes.');
    const limit =
      season.mode === 'constant'
        ? constantReplayLimit(db, group)
        : ({ kind: 'through-now', instant: now } as const);
    if (limit) targets.push({ leagueId: season.leagueId, limit });
  }
  return targets;
}

function constantReplayLimit(
  db: DatabaseSync,
  seasons: readonly { readonly id: string }[],
): { readonly kind: 'through-progress'; readonly slate: number } | undefined {
  const clocks = seasons.map(({ id }) => readClock(db, id));
  if (clocks.every((clock) => clock === undefined)) return undefined;
  const slates = clocks.map((clock) => clock?.slate);
  if (slates.some((slate) => slate === undefined) || new Set(slates).size !== 1)
    conflict('The paired season clocks disagree.');
  return { kind: 'through-progress', slate: slates[0]! };
}

export function reseedLeagues(db: DatabaseSync, seed: number, preset: SeasonPreset) {
  return inTransaction(db, () => {
    db.exec(
      'DELETE FROM discipline_credits; DELETE FROM discipline_cases; DELETE FROM discipline_interims; DELETE FROM discipline_waiting_managers;',
    );
    db.exec('UPDATE world_identity SET lineage=lower(hex(randomblob(16))) WHERE id=1');
    resetRecords(db);
    const branding = captureBranding(db);
    db.exec(`
      DELETE FROM farm_day_player_claims;
      DELETE FROM farm_final_receipts;
      DELETE FROM farm_day_teams;
      DELETE FROM farm_days;
      DELETE FROM farm_skipped_ranges;
      DELETE FROM farm_move_receipts;
      DELETE FROM farm_decision_receipts;
      DELETE FROM farm_decision_state;
      DELETE FROM farm_pool_team_metrics;
      DELETE FROM farm_provisioning;
      DELETE FROM club_farm_links;
      DELETE FROM farm_bootstrap_receipts;
      UPDATE farm_settings SET last_date=NULL,last_outcome=NULL,revision=revision+1 WHERE singleton=1;
    `);
    db.exec(`
      DELETE FROM season_publication_requests;
      DELETE FROM hall_inductions;
      DELETE FROM world_honors;
      DELETE FROM world_honor_windows;
      DELETE FROM world_honor_clock;
      DELETE FROM coach_assignments;
      DELETE FROM league_publication_holds;
      DELETE FROM player_designations;
      DELETE FROM club_trades;
      DELETE FROM trade_contract_segments;
      DELETE FROM contract_unit_credits;
      DELETE FROM contract_season_units;
      DELETE FROM medical_roster_reserves;
      DELETE FROM season_closures;
      DELETE FROM farm_market_reviews;
      DELETE FROM market_pool_candidates;
      DELETE FROM market_pool_runs;
      DELETE FROM player_market_exposures;
      DELETE FROM market_activity;
      DELETE FROM player_unsigned_streaks WHERE player_id IN (SELECT player_id FROM player_memberships);
      DELETE FROM offseason_ticks;
      DELETE FROM offseason_windows;
      DELETE FROM club_market_policies;
      UPDATE offseason_clock SET active_tick=NULL,next_due=NULL;
      DELETE FROM contract_operations;
      DELETE FROM contract_closures;
      DELETE FROM offseason_player_snapshots;
      DELETE FROM player_workload_carry;
      DELETE FROM offseason_transactions;
      DELETE FROM offseason_offers;
      DELETE FROM offseason_valuations;
      DELETE FROM player_market_preferences;
      DELETE FROM released_salary_obligations;
      DELETE FROM contract_season_credits;
      DELETE FROM player_contracts;
      DELETE FROM club_season_ordinals;
      DELETE FROM club_season_allocations;
      DELETE FROM club_budget_adjustments;
      DELETE FROM club_budgets;
      DELETE FROM player_injuries;
      DELETE FROM scouting_evaluations;
      DELETE FROM scouting_jobs;
      DELETE FROM scouting_refreshes;
      DELETE FROM notable_plays;
      DELETE FROM notable_game_tracking;
      DELETE FROM league_game_events;
      DELETE FROM league_game_results;
      DELETE FROM league_game_runs;
      DELETE FROM season_playoffs;
      DELETE FROM league_clock;
      DELETE FROM scheduled_games;
      DELETE FROM season_club_branding;
      DELETE FROM season_league_branding;
      DELETE FROM season_clubs;
      DELETE FROM season_divisions;
      UPDATE seasons SET partner_season_id=NULL;
      DELETE FROM seasons;
      UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1;
      DELETE FROM league_drafts;
      DELETE FROM player_identity_remaps WHERE player_id IN (SELECT player_id FROM player_memberships);
      CREATE TEMP TABLE reseeded_players AS SELECT DISTINCT player_id FROM player_memberships;
      DELETE FROM player_memberships;
      DELETE FROM players WHERE id IN (SELECT player_id FROM reseeded_players);
      DROP TABLE reseeded_players;
      DELETE FROM teams;
      DELETE FROM divisions;
      DELETE FROM leagues;
    `);
    honorClock(db, Date.now());
    for (const league of leaguePresets) provisionStandaloneLeague(db, { league, seed, preset });
    restoreBranding(db, branding);
    captureReseededBranding(db);
    return leaguePresets.length;
  });
}

export function readReseedSelection(
  seed: unknown,
  preset: unknown,
): { seed: number; preset: SeasonPreset } {
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    invalid('Enter a seed between 0 and 4294967295.');
  }
  if (preset !== 'short' && preset !== 'full') invalid('Choose a short or full season.');
  return { seed, preset };
}
