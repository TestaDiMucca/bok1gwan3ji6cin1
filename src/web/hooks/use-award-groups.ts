import { useEffect, useState } from 'react';
import { worldApiPath } from '#api/world-scope';
import type { AwardGroup } from '#models/awards';

type Listener = (groups: AwardGroup[]) => void;
const cache = new Map<string, { at: number; groups: AwardGroup[] }>();
const pending = new Map<string, Map<string, Listener[]>>();
let scheduled = false;

function requestPlayer(id: string, listener: Listener) {
  const path = worldApiPath('/api/awards/players');
  const key = JSON.stringify([path, id]);
  const found = cache.get(key);
  if (found && Date.now() - found.at < 60000) {
    listener(found.groups);
    return;
  }
  const batch = pending.get(path) ?? new Map<string, Listener[]>();
  const listeners = batch.get(id) ?? [];
  listeners.push(listener);
  batch.set(id, listeners);
  pending.set(path, batch);
  if (!scheduled) {
    scheduled = true;
    setTimeout(flush, 0);
  }
}

function flush() {
  scheduled = false;
  const batches = [...pending];
  pending.clear();
  for (const [path, batch] of batches) {
    const ids = [...batch.keys()];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const chunk = ids.slice(offset, offset + 100);
      void fetch(`${path}?ids=${encodeURIComponent(chunk.join(','))}`)
        .then((response) => {
          if (!response.ok) throw new Error('Award request failed.');
          return response.json() as Promise<Record<string, AwardGroup[]>>;
        })
        .then((result) => {
          for (const id of chunk) {
            const groups = result[id] ?? [];
            cache.set(JSON.stringify([path, id]), { at: Date.now(), groups });
            for (const notify of batch.get(id) ?? []) notify(groups);
          }
        })
        .catch(() => {
          for (const id of chunk) for (const notify of batch.get(id) ?? []) notify([]);
        });
    }
  }
}

export function usePlayerAwards(id: string) {
  const path = worldApiPath('/api/awards/players');
  const [value, setValue] = useState<{ id: string; path: string; groups: AwardGroup[] }>();
  useEffect(() => {
    let active = true;
    const refresh = () =>
      requestPlayer(id, (groups) => {
        if (active) setValue({ id, path, groups });
      });
    refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id, path]);
  return value?.id === id && value.path === path ? value.groups : [];
}
