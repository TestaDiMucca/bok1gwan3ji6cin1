import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { cityAffinity } from '#helpers/city-affinity';
import { readCity } from '#server/world/cities/repository';
import {
  projectTimeSkills,
  readSkillOverrides,
  type SkillOverrides,
} from '#server/baseball/players/time/projection';
import { readBurden } from '#server/baseball/players/time/injury';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { latestCompletedEvidence } from './evidence.ts';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readAwardEffect, type AwardEffect } from '#server/baseball/awards/modifiers';
import { conflict } from '#server/application/management/errors';

/** Private immutable observations for one operation and destination; no offer decision lives here. */
export function freezePlayerSnapshot(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  teamId: string,
): PlayerSnapshot {
  const freeze = () => freezeSnapshot(db, operationKey, playerId, teamId);
  return db.isTransaction ? freeze() : inTransaction(db, freeze);
}

function freezeSnapshot(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  teamId: string,
): PlayerSnapshot {
  const existing = readPlayerSnapshot(db, operationKey, playerId, teamId);
  if (existing) return existing;
  const snapshot = capturePlayerSnapshot(db, operationKey, playerId, teamId);
  db.prepare(
    'INSERT INTO offseason_player_snapshots(operation_key,player_id,team_id,snapshot) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
  ).run(operationKey, playerId, teamId, JSON.stringify(snapshot));
  return readPlayerSnapshot(db, operationKey, playerId, teamId)!;
}

/** Capture the same observations without persisting a frozen operation. */
export function capturePlayerSnapshot(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  teamId: string,
): PlayerSnapshot {
  const row = db.prepare('SELECT role,player,revision FROM players WHERE id=?').get(playerId);
  const team = db.prepare('SELECT city_id,revision FROM teams WHERE id=?').get(teamId);
  if (!row || !team)
    throw new Error('A player snapshot requires an existing person and destination club.');
  const base = JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher;
  const readiness = readReadiness(db, playerId) ?? null;
  const timeOverrides = readSkillOverrides(db, playerId);
  const city = team.city_id ? readCity(db, String(team.city_id)) : undefined;
  const affinityPlayer = {
    hometown: base.hometown,
    birthplace: base.birthplace,
    interests: base.interests,
  };
  return {
    version: 1,
    operationKey,
    playerId,
    teamId,
    role: row.role as 'batter' | 'pitcher',
    playerRevision: Number(row.revision),
    teamRevision: Number(team.revision),
    base,
    projected: projectTimeSkills(base, readiness?.readiness ?? 0, timeOverrides),
    timeOverrides,
    timeBurden: readBurden(db, playerId).effective,
    readiness,
    affinity: {
      player: affinityPlayer,
      city: city ? { id: city.id, scene: city.scene, revision: city.revision } : null,
      value: city ? cityAffinity(affinityPlayer, city) : { hometown: false, scene: 0 },
    },
    evidence: latestCompletedEvidence(db, playerId),
    awardEffect: readAwardEffect(db, playerId),
  };
}

export interface PlayerSnapshot {
  readonly version: 1;
  readonly operationKey: string;
  readonly playerId: string;
  readonly teamId: string;
  readonly role: 'batter' | 'pitcher';
  readonly playerRevision: number;
  readonly teamRevision: number;
  readonly base: LeagueBatter | LeaguePitcher;
  readonly projected: LeagueBatter | LeaguePitcher;
  readonly timeOverrides?: SkillOverrides;
  readonly timeBurden?: number;
  readonly readiness: ReturnType<typeof readReadiness> | null;
  readonly affinity: {
    readonly player: Parameters<typeof cityAffinity>[0];
    readonly city: {
      readonly id: string;
      readonly scene: Parameters<typeof cityAffinity>[1]['scene'];
      readonly revision: number;
    } | null;
    readonly value: ReturnType<typeof cityAffinity>;
  };
  readonly evidence: ReturnType<typeof latestCompletedEvidence>;
  readonly awardEffect?: AwardEffect;
}

export function readPlayerSnapshot(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  teamId: string,
): PlayerSnapshot | undefined {
  const row = db
    .prepare(
      'SELECT snapshot FROM offseason_player_snapshots WHERE operation_key=? AND player_id=? AND team_id=?',
    )
    .get(operationKey, playerId, teamId);
  if (!row) return undefined;
  const snapshot = JSON.parse(String(row.snapshot)) as PlayerSnapshot | { version: number };
  if (snapshot.version !== 1) conflict('This operation snapshot has been archived.');
  return snapshot as PlayerSnapshot;
}
