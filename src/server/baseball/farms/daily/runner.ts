import { setImmediate as yieldLoop, setTimeout as sleep } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import {
  checkpointWrites,
  matchesLiveCheckpoint,
  readStoredGame,
  resultWrite,
} from '#server/baseball/league/history/game-checkpoints';
import { notableGameWrites } from '#server/baseball/league/history/notable-writes';
import { pendingFarmDay, pendingFarmSlot, type FarmDailyWrite } from './repository.ts';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';

type Writer = Pick<ReturnType<typeof createWriteQueue>, 'write'>;
type FarmSnapshot = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export interface FarmDailyPacing {
  readonly now: () => number;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** One bounded game worker per world. Every checkpoint and final waits for the SQLite writer. */
export function startFarmDailyRunner(
  db: DatabaseSync,
  writer: Writer,
  pacing: FarmDailyPacing,
  timeZone: string,
  onError: (error: unknown) => void,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
) {
  const abort = new AbortController();
  const wait = (ms: number) =>
    pacing.wait ? pacing.wait(ms, abort.signal) : sleep(ms, undefined, { signal: abort.signal });
  let failed = false;
  const done = run();

  async function run() {
    try {
      await writer.write([{ farmDaily: { kind: 'initialize', now: pacing.now(), timeZone } }]);
    } catch (error) {
      if (!abort.signal.aborted) onError(error);
      return;
    }
    while (!abort.signal.aborted) {
      try {
        const day = pendingFarmDay(db);
        if (day) {
          if (day.status === 'preparing') {
            await writer.write([{ farmDaily: { kind: 'prepare', now: pacing.now() } }]);
            continue;
          }
          const game = day.games[0];
          if (game) await play(game.gameId);
          else await wait(250);
          continue;
        }
        const slot = pendingFarmSlot(db, pacing.now());
        if (slot && slot.at <= pacing.now()) {
          await writer.write([{ farmDaily: { kind: 'claim', now: pacing.now() } }]);
          continue;
        }
        failed = false;
        await wait(slot ? Math.min(60_000, Math.max(250, slot.at - pacing.now())) : 60_000);
      } catch (error) {
        if (abort.signal.aborted) return;
        failed = true;
        onError(error);
        try {
          await wait(5_000);
        } catch {
          return;
        }
      }
    }
  }

  async function play(gameId: string) {
    const stored = readStoredGame(db, gameId);
    if (!stored) throw new Error(`Farm game ${gameId} has no frozen inputs.`);
    if (stored.status === 'final') {
      await recoverFinalGame(writer, gameId, stored, pacing.now);
      return;
    }
    const frozen = JSON.parse(stored.inputs) as FrozenGame;
    const playback = createLeaguePlayback(frozen);
    let cursor = 0;
    while (cursor < stored.cursor) {
      if (abort.signal.aborted) return;
      playback.advance();
      cursor++;
      if (cursor % 64 === 0) await yieldLoop();
    }
    if (!matchesLiveCheckpoint(playback.snapshot() as FarmSnapshot, stored.snapshot))
      throw new Error(`Farm game ${gameId} does not match its saved checkpoint.`);
    onInfo(
      { job: 'farm-game', event: cursor ? 'resumed' : 'started', gameId, cursor },
      cursor ? 'Farm game resumed.' : 'Farm game started.',
    );
    while (!abort.signal.aborted && playback.snapshot().status === 'playing') {
      const previous = cursor;
      const events = [];
      for (let index = 0; index < 16 && playback.snapshot().status === 'playing'; index++) {
        const event = playback.advance();
        if (event) events.push(event);
        cursor++;
      }
      const snapshot = playback.snapshot() as FarmSnapshot;
      const writes = checkpointWrites(
        gameId,
        previous,
        events,
        snapshot,
        pacing.now(),
        playback.pitchingDecisions(),
        playback.notablePlays(),
        snapshot.status === 'final',
        playback.situationalStats(),
      );
      if (snapshot.status === 'final') {
        writes.push(
          resultWrite(
            gameId,
            snapshot.result,
            pacing.now(),
            playback.pitchingDecisions(),
            snapshot,
          ),
        );
        writes.push(...playback.reviewWrites(gameId));
        writes.push(...notableGameWrites(gameId, playback.notablePlays()!));
        writes.push({
          farmFinal: {
            gameId,
            now: pacing.now(),
            situational: playback.situationalStats(),
          },
        });
        writes.push({ farmDecision: { sourceGameId: gameId, now: pacing.now() } });
      }
      await writer.write(writes);
      await yieldLoop();
    }
    if (!abort.signal.aborted && playback.snapshot().status === 'final')
      onInfo({ job: 'farm-game', event: 'completed', gameId, cursor }, 'Farm game completed.');
  }

  return {
    failed: () => failed,
    close: async () => {
      abort.abort();
      await done;
    },
  };
}

async function recoverFinalGame(
  writer: Writer,
  gameId: string,
  stored: NonNullable<ReturnType<typeof readStoredGame>>,
  now: () => number,
) {
  const recovery = createLeaguePlayback(JSON.parse(stored.inputs) as FrozenGame);
  for (let cursor = 0; cursor < stored.cursor; cursor++) {
    recovery.advance();
    if (cursor % 64 === 0) await yieldLoop();
  }
  const replayed = recovery.snapshot();
  if (replayed.status !== 'final' || !matchesLiveCheckpoint(replayed, stored.snapshot))
    throw new Error(`Farm game ${gameId} final replay did not match its saved checkpoint.`);
  await writer.write([
    ...notableGameWrites(gameId, recovery.notablePlays()!),
    { farmFinal: { gameId, now: now(), situational: recovery.situationalStats() } },
    { farmDecision: { sourceGameId: gameId, now: now() } },
  ]);
}

export function saveFarmSettings(
  writer: Writer,
  input: Omit<Extract<FarmDailyWrite, { kind: 'settings' }>, 'kind'>,
) {
  return writer.write([{ farmDaily: { kind: 'settings', ...input } }]);
}
