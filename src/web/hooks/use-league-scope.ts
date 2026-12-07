import { createContext, useContext } from 'react';

export const LeagueScope = createContext<string | undefined>(undefined);

export function useLeagueId() {
  return useContext(LeagueScope);
}
