import { createContext, useContext } from 'react';

export const LeagueScope = createContext<string | undefined>(undefined);
export const LeagueArchive = createContext(false);

export function useLeagueId() {
  return useContext(LeagueScope);
}
