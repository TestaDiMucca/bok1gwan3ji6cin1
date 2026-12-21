import type { DatabaseSync } from 'node:sqlite';
import type { GameResult } from '#models/game-result';
import type { OppositionEvidence } from '#models/opposition-report';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';

export const emptyOppositionEvidence = (): OppositionEvidence => ({
  pitches: 0,
  shows: 0,
  attempts: 0,
  contacts: 0,
  left: 0,
  right: 0,
});

/** Save only observed cues from games using the new policy, before playback is pruned. */
export function rollupOpposition(
  db: DatabaseSync,
  gameId: string,
  inputs: string,
  snapshot: string,
  seasons: Readonly<Record<'away' | 'home', string>>,
  completedAt: number,
) {
  if (!inputs || !snapshot) return;
  const frozen = JSON.parse(inputs) as FrozenGame;
  if (!frozen.tuning?.v3?.defensiveAlignment) return;
  const result = (JSON.parse(snapshot) as { result?: GameResult }).result;
  if (!result) return;
  const groups = oppositionGroups(result, seasons);
  const insert = db.prepare(`INSERT INTO stats_opposition_evidence
    (game_id,season_id,player_id,completed_at,pitches,shows,attempts,contacts,left_contacts,right_contacts,run_chances,run_attempts)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(game_id,player_id) DO NOTHING`);
  for (const [key, { season, counts }] of groups) {
    const [, player] = JSON.parse(key) as [string, string];
    insert.run(
      gameId,
      season,
      player,
      completedAt,
      counts.pitches,
      counts.shows,
      counts.attempts,
      counts.contacts,
      counts.left,
      counts.right,
      counts.runChances ?? 0,
      counts.runAttempts ?? 0,
    );
  }
}

function oppositionGroups(result: GameResult, seasons: Readonly<Record<'away' | 'home', string>>) {
  const groups = new Map<string, { season: string; counts: ReturnType<typeof mutableEvidence> }>();
  if (result.oppositionEvidence) {
    for (const side of ['away', 'home'] as const) {
      for (const [player, evidence] of Object.entries(result.oppositionEvidence[side])) {
        if (!evidence.pitches && !evidence.runChances) continue;
        groups.set(JSON.stringify([seasons[side], player]), {
          season: seasons[side],
          counts: {
            ...evidence,
            runChances: evidence.runChances ?? 0,
            runAttempts: evidence.runAttempts ?? 0,
          },
        });
      }
    }
  } else {
    for (const play of result.plays) {
      const key = JSON.stringify([seasons[play.batting], play.batterId]);
      const group = groups.get(key) ?? { season: seasons[play.batting], counts: mutableEvidence() };
      const counts = group.counts;
      for (const pitch of play.pitches) {
        if (pitch.intentional) continue;
        counts.pitches++;
        counts.shows += Number(Boolean(pitch.buntShown));
        counts.attempts += Number(Boolean(pitch.buntAttempt));
      }
      if (play.contact && !play.pitches.at(-1)?.buntAttempt && play.contact.x !== 0) {
        counts.contacts++;
        counts.left += Number(play.contact.x < 0);
        counts.right += Number(play.contact.x > 0);
      }
      groups.set(key, group);
    }
  }
  return groups;
}

function mutableEvidence() {
  return {
    pitches: 0,
    shows: 0,
    attempts: 0,
    contacts: 0,
    left: 0,
    right: 0,
    runChances: 0,
    runAttempts: 0,
  };
}
