import { differentiationPolicy } from '#data/differentiation/policy';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { DatabaseSync } from 'node:sqlite';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { FrozenReadiness } from '#server/baseball/players/readiness/repository';
import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { buildScrubFixture, type ScrubPerson, type ScrubLineupAssignments } from './roster.ts';
import type { LeagueEcosystem } from '#models/league/ecosystem';

// Keep all scrub eligibility checks shared by full-pool and retirement reads.
export const scrubPoolSource = `FROM players p
    LEFT JOIN player_readiness r ON r.player_id=p.id LEFT JOIN player_time t ON t.player_id=p.id WHERE p.retired=0 AND p.public_known=1
    AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
    AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM player_injuries i WHERE i.player_id=p.id AND
      i.after_completed+i.games_out-
      (SELECT count(*) FROM scheduled_games g JOIN league_game_results final ON final.game_id=g.id WHERE g.home_team_id=i.club_id OR g.away_team_id=i.club_id)
      - (i.originating_game_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM league_game_results final WHERE final.game_id=i.originating_game_id))>0)`;

/** The caller owns the read transaction. An optional list limits the returned players. */
export function readScrubPool(
  db: DatabaseSync,
  ids?: readonly string[],
  ecosystem?: LeagueEcosystem,
): ScrubPerson[] {
  return db
    .prepare(
      `SELECT p.role,p.player,coalesce(r.readiness,0) AS readiness,t.overrides
    ${scrubPoolSource} ${ecosystem ? 'AND EXISTS(SELECT 1 FROM player_ecosystems e WHERE e.player_id=p.id AND e.ecosystem=?)' : ''}
    ${ids ? 'AND p.id IN (SELECT value FROM json_each(?))' : ''} ORDER BY p.id`,
    )
    .all(...(ecosystem ? [ecosystem] : []), ...(ids ? [JSON.stringify(ids)] : []))
    .map((row) => ({
      role: row.role as ScrubPerson['role'],
      profile: JSON.parse(String(row.player)),
      readiness: Number(row.readiness),
      timeOverrides: row.overrides ? JSON.parse(String(row.overrides)) : {},
    }));
}

export function freezeScrubGame(
  db: DatabaseSync,
  seed: number,
  tuningProfile: LeagueTuningId = currentSeasonEngine.tuningProfile,
  assignments?: ScrubLineupAssignments,
  ecosystem: LeagueEcosystem = 'men',
): FrozenGame | undefined {
  const pool = readScrubPool(db, undefined, ecosystem);
  const card = buildScrubFixture(pool, seed, assignments);
  if (!card) return undefined;
  const base: SimulationTuning = leagueTuningProfiles[tuningProfile];
  const fixture = {
    ...card,
    differentiation: { modifiers: false, quirks: base.differentiation?.quirks ?? false },
    differentiationPolicy,
  };
  const modifier = chooseGameModifier(fixture, base.gameModifiers);
  const players: Record<string, FrozenReadiness['players'][string]> = Object.fromEntries(
    pool.map(({ profile }) => [
      profile.id,
      {
        competition: 'scrub',
        traits: { reads: profile.traits?.reads, composure: profile.traits?.composure },
      },
    ]),
  );
  return {
    fixture: modifier ? { ...fixture, gameModifier: modifier } : fixture,
    pitchers: {
      away: (fixture.away.startingPitcher as import('#models/exhibition').AvailablePitcher)
        .repertoire,
      home: (fixture.home.startingPitcher as import('#models/exhibition').AvailablePitcher)
        .repertoire,
    },
    readiness: { policyVersion: 1, players },
    tuning: { ...base, injuries: undefined },
    tuningProfile,
    engine: currentSeasonEngine.engine,
    scorerVersion: currentSeasonEngine.scorerVersion,
  };
}
