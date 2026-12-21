import { createContext, createElement, useContext, type ReactNode } from 'react';
import { usePollingRead } from './use-polling-read.ts';
import type { WorldSummary } from '#models/world';

async function readWorlds(signal: AbortSignal): Promise<WorldSummary[]> {
  const response = await fetch('/api/worlds', { signal });
  if (!response.ok) throw new Error('Worlds could not be loaded.');
  return response.json();
}

function useWorldConnection() {
  return usePollingRead(readWorlds, 30000, true);
}

const SiteConnection = createContext<ReturnType<typeof useWorldConnection> | undefined>(undefined);

export function SiteConnectionProvider({ children }: { children: ReactNode }) {
  const connection = useWorldConnection();
  return createElement(SiteConnection.Provider, { value: connection }, children);
}

export function useSiteConnection() {
  return useContext(SiteConnection);
}
