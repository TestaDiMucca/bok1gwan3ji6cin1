import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import type { LeagueClass } from '#models/league/classification';
import type { Player } from '#models/exhibition';
import type { PlayerTraits } from '#models/player-profile';
import type { FrozenGame } from '#server/games/playback';
import type { GameEvent, GameResult } from '#models/game-result';
import {
  advanceReadiness,
  projectGameSkills,
  readinessPolicy,
  type ReadinessState,
  type CompetitionClass,
} from './policy.ts';
import { actualExposures } from './exposure.ts';
import { quirkStrength } from '#simulation/differentiation/quirks';

export interface FrozenReadiness {
  readonly policyVersion: 1;
  readonly players: Readonly<
    Record<
      string,
      {
        readonly competition: CompetitionClass;
        readonly traits: Pick<PlayerTraits, 'reads' | 'composure'>;
      }
    >
  >;
}

/** The stable generation identity gives potential its own stream across preview and save. */
export function initializeReadiness(
  db: DatabaseSync,
  id: string,
  competition?: LeagueClass,
  replacement = false,
  generationKey = id,
) {
  const draw = randomFor(0, `readiness/potential/${generationKey}`)();
  const reference = competition ? readinessPolicy.reference[competition] : 0;
  const initial = replacement ? Math.max(-0.5, reference - 0.15) : reference;
  db.prepare(
    `INSERT INTO player_readiness(player_id,potential,readiness,peak,policy_version,revision)
    VALUES(?,?,?,?,1,0) ON CONFLICT(player_id) DO NOTHING`,
  ).run(id, draw ** 2, initial, initial);
}

export function readReadiness(db: DatabaseSync, id: string): ReadinessState | undefined {
  return db
    .prepare(
      'SELECT potential,readiness,peak,policy_version AS policyVersion,revision FROM player_readiness WHERE player_id=?',
    )
    .get(id) as unknown as ReadinessState | undefined;
}

export function projectRoster<
  T extends {
    lineup: readonly Player[];
    bench: readonly Player[];
    rotation: readonly Player[];
    bullpen: readonly Player[];
  },
>(
  db: DatabaseSync,
  roster: T,
  seasonId: string,
  frozen: Record<string, FrozenReadiness['players'][string]>,
): T {
  const competition = (db.prepare('SELECT classification FROM seasons WHERE id=?').get(seasonId)
    ?.classification ?? 'sun') as LeagueClass;
  const project = <P extends Player>(player: P): P => {
    frozen[player.id] = {
      competition,
      traits: { reads: player.traits?.reads, composure: player.traits?.composure },
    };
    return projectGameSkills(player, readReadiness(db, player.id)?.readiness ?? 0);
  };
  return {
    ...roster,
    lineup: roster.lineup.map(project),
    bench: roster.bench.map(project),
    rotation: roster.rotation.map(project),
    bullpen: roster.bullpen.map(project),
  };
}

/** Called only by the writer, after the final result, inside its transaction. */
export function applyGameReadiness(db: DatabaseSync, gameId: string) {
  const row = db
    .prepare(
      `SELECT run.inputs,run.snapshot FROM league_game_results r
    JOIN league_game_runs run ON run.game_id=r.game_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return;
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  if (frozen.readiness?.policyVersion !== 1) return;
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
  if (!result) return;
  const receipt = db
    .prepare('INSERT INTO readiness_sources(game_id) VALUES(?) ON CONFLICT DO NOTHING')
    .run(gameId);
  if (!receipt.changes) return;
  const save = db.prepare(
    'UPDATE player_readiness SET readiness=?,peak=?,revision=revision+1 WHERE player_id=?',
  );
  const players = readinessPlayers(frozen);
  const expanded = frozen.fixture.differentiation?.quirks ? frozen.tuning.v3?.newQuirks : undefined;
  const events = function* () {
    if (
      result.away.fielding &&
      result.home.fielding &&
      result.away.pitchingAppearances &&
      result.home.pitchingAppearances
    )
      return;
    for (const row of db
      .prepare('SELECT event FROM league_game_events WHERE game_id=? ORDER BY sequence')
      .iterate(gameId))
      yield JSON.parse(String(row.event)) as GameEvent;
  };
  for (const [id, exposure] of actualExposures(result, frozen.fixture, events())) {
    const context = frozen.readiness.players[id];
    const state = readReadiness(db, id);
    if (!context || !state || exposure <= 0) continue;
    const player = players.get(id);
    const next = advanceReadiness(
      state,
      exposure,
      context.competition,
      context.traits,
      readinessPolicy,
      player ? quirkStrength(player, 'diligence') : 0,
      expanded,
    );
    save.run(next.readiness, next.peak, id);
  }
}

function readinessPlayers(frozen: FrozenGame) {
  return new Map(
    [
      ...frozen.fixture.away.lineup,
      ...frozen.fixture.home.lineup,
      ...(frozen.fixture.away.available?.bench ?? []),
      ...(frozen.fixture.home.available?.bench ?? []),
      frozen.fixture.away.startingPitcher,
      frozen.fixture.home.startingPitcher,
      ...(frozen.fixture.away.available?.relief ?? []),
      ...(frozen.fixture.home.available?.relief ?? []),
    ].map((player) => [player.id, player]),
  );
}
