import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { readWorldView } from '#server/application/management/world/world';
import { createWorkerClient } from './thread.ts';
import { renderArtwork, type ArtworkRequest } from '#server/application/management/artwork/render';
import { executePreview, type PreviewRequest, type PreviewResult } from './previews.ts';

export type WorldRead =
  | { kind: 'world'; management: boolean }
  | { kind: 'artwork'; request: ArtworkRequest }
  | { kind: 'preview'; request: PreviewRequest };
export type WorldReadResult = unknown;

export function createWorldReads(db: DatabaseSync, directory?: string) {
  type Client = ReturnType<typeof createWorkerClient<WorldRead, WorldReadResult>>;
  const clients = new Map<WorldRead['kind'], Client>();
  let closed = false;
  return {
    load(management: boolean) {
      return read({ kind: 'world', management }) as Promise<ReturnType<typeof readWorldView>>;
    },
    artwork(request: ArtworkRequest) {
      return read({ kind: 'artwork', request }) as Promise<string | null>;
    },
    preview<T extends PreviewRequest>(request: T) {
      return read({ kind: 'preview', request }) as Promise<PreviewResult<T>>;
    },
    async close() {
      closed = true;
      const current = [...clients.values()];
      clients.clear();
      await Promise.all(current.map((client) => client.close()));
    },
  };
  function read(request: WorldRead): Promise<WorldReadResult> {
    if (closed) return Promise.reject(new Error('World reads are closed.'));
    if (!directory) return Promise.resolve().then(() => readLocal(db, request));
    let client = clients.get(request.kind);
    if (!client) {
      const entry = new URL(
        import.meta.url.endsWith('.ts') ? './world-read-worker.ts' : './world-read-worker.js',
        import.meta.url,
      );
      const current = createWorkerClient<WorldRead, WorldReadResult>(
        entry,
        { filename: join(directory, 'world.sqlite') },
        32,
        () => {
          if (clients.get(request.kind) === current) {
            clients.delete(request.kind);
            void current.close();
          }
        },
      );
      client = current;
      clients.set(request.kind, current);
    }
    return client.request(request);
  }
}

export function readLocal(db: DatabaseSync, request: WorldRead): WorldReadResult {
  if (request.kind === 'world') return readWorldView(db, request.management);
  if (request.kind === 'artwork') return renderArtwork(db, request.request);
  return executePreview(db, request.request);
}
