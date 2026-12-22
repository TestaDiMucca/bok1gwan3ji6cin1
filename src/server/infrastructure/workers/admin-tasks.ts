import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import type { PlaybackSettings } from '#models/admin';
import type { LeagueRerollProgress } from '#models/league/reroll';
import type { SeasonPreset } from '#models/league/league';
import type { WorldMapData } from '#models/world-map';
import type { WorldDraftCity, WorldSummary } from '#models/world';
import type { DatabaseSync } from 'node:sqlite';
import { DatabaseSync as Sqlite } from 'node:sqlite';
import { basename, join } from 'node:path';
import { catchUpLeagues, finishCatchUp, prepareCatchUp } from '#server/baseball/league/catch-up';
import { simulatableRounds } from '#server/baseball/league/current-round';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { conflict } from '#server/application/management/errors';
import { effectiveLeaguePlayback } from '#server/application/management/playback-settings';
import {
  reseedLeagues,
  resetCurrentSeasonsAndReplay,
} from '#server/application/management/world/world-maintenance';
import { rerollLeague } from '#server/application/management/leagues/reroll/operation';
import { parseWorldMap } from '#server/world/lifecycle/world-map';
import { trackLongReads } from '#server/infrastructure/storage/long-queries';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeWorldDatabase } from '#server/world/lifecycle/initialize';
import { backUpDatabase } from '#server/infrastructure/storage/world/world-backup';

type DatabaseTask = { readonly directory: string; readonly settings: PlaybackSettings } & (
  | { readonly kind: 'reseed'; readonly seed: number; readonly preset: SeasonPreset }
  | { readonly kind: 'reset'; readonly now: number }
  | {
      readonly kind: 'reroll';
      readonly leagueId: string;
      readonly revision: number;
      readonly now: number;
      readonly resumeId?: string;
      readonly unpublishedOnly?: boolean;
    }
  | {
      readonly kind: 'catch-up';
      readonly leagueId: string;
      readonly seasonId: string;
      readonly cutoff: number;
      readonly simulationNow?: number;
    }
  | {
      readonly kind: 'round';
      readonly leagueId: string;
      readonly seasonId: string;
      readonly slate: number;
    }
);

export type AdminTask =
  | DatabaseTask
  | { readonly kind: 'map'; readonly svg: unknown }
  | {
      readonly kind: 'initialize';
      readonly directory: string;
      readonly world: WorldSummary;
      readonly map?: WorldMapData;
      readonly cities?: readonly WorldDraftCity[];
      readonly generateCities: boolean;
    };
interface Results {
  map: WorldMapData;
  initialize: void;
  reseed: number;
  reset: number;
  reroll: { id: string; backup?: string };
  'catch-up': { finalized: number; seasonIds: string[] };
  round: { slate: number; finalized: number; leagueName: string };
}
export type AdminTaskResult<T extends AdminTask> = Results[T['kind']];

/** Execute the same task directly in focused tests. The caller owns lifecycle locks. */
export async function executeAdminTask<T extends AdminTask>(
  task: T,
  onProgress?: (progress: LeagueRerollProgress) => void,
  signal?: AbortSignal,
  writer?: ReturnType<typeof createWriteQueue>,
): Promise<AdminTaskResult<T>> {
  if (task.kind === 'map') return parseWorldMap(task.svg) as AdminTaskResult<T>;
  if (task.kind === 'initialize') {
    const db = openLeagueDatabase(task.directory);
    try {
      initializeWorldDatabase(db, task.world, true, task.map, task.cities, task.generateCities);
      return undefined as AdminTaskResult<T>;
    } finally {
      db.close();
    }
  }
  const db = trackLongReads(
    new Sqlite(join(task.directory, 'world.sqlite'), { timeout: 5000 }),
    task.directory,
  );
  try {
    return (await executeDatabaseTask(db, task, onProgress, signal, writer)) as AdminTaskResult<T>;
  } finally {
    db.close();
  }
}

async function executeDatabaseTask(
  db: DatabaseSync,
  task: DatabaseTask,
  onProgress?: (progress: LeagueRerollProgress) => void,
  signal?: AbortSignal,
  writer?: ReturnType<typeof createWriteQueue>,
): Promise<Results[DatabaseTask['kind']]> {
  const filename = join(task.directory, 'world.sqlite');
  const pacing = {
    slatePauseMs: task.settings.roundPauseMs,
    leaguePacing: (id: string) => effectiveLeaguePlayback(db, id, task.settings),
  };
  if (task.kind === 'reseed') return reseedLeagues(db, task.seed, task.preset);
  if (task.kind === 'reroll') {
    const backup = task.unpublishedOnly
      ? undefined
      : basename(await backUpDatabase(db, task.directory));
    return { ...(await rerollLeague(db, filename, task, onProgress)), backup };
  }
  if (task.kind === 'reset') return resetCurrentSeasonsAndReplay(db, filename, task.now, pacing);
  if (task.kind === 'catch-up') {
    if (
      !catchUpLeagues(db, task.cutoff).some(
        (league) => league.leagueId === task.leagueId && league.seasonId === task.seasonId,
      )
    )
      conflict('That monthly season is no longer available for catch-up.');
    const operation = writer
      ? ((await writer.writeResult([
          {
            catchUpPrepare: {
              leagueId: task.leagueId,
              seasonId: task.seasonId,
              instant: task.cutoff,
            },
          },
        ])) as ReturnType<typeof prepareCatchUp>)
      : prepareCatchUp(db, task.leagueId, task.seasonId, task.cutoff);
    let finalized = 0;
    for (const leagueId of operation.leagueIds) {
      if (signal?.aborted) break;
      finalized += await fastForwardLeague(db, filename, {
        leagueId,
        writer,
        limit: { kind: 'through-now', instant: operation.cutoff },
        signal: signal ?? new AbortController().signal,
        now: task.simulationNow === undefined ? undefined : () => task.simulationNow!,
        ...pacing,
      });
    }
    if (!signal?.aborted) {
      if (writer)
        await writer.write([
          { publication: { kind: 'finish-catch-up', seasonIds: operation.seasonIds } },
        ]);
      else finishCatchUp(db, operation.seasonIds);
    }
    return { finalized, seasonIds: operation.seasonIds };
  }
  const round = simulatableRounds(db).find((candidate) => candidate.leagueId === task.leagueId);
  if (!round || round.seasonId !== task.seasonId || round.slate !== task.slate)
    conflict('That round is no longer available. Select the current round.');
  const finalized = await fastForwardLeague(db, filename, {
    leagueId: task.leagueId,
    limit: { kind: 'single-round', slate: task.slate },
    signal: new AbortController().signal,
    ...pacing,
  });
  return { slate: task.slate, finalized, leagueName: round.leagueName };
}
