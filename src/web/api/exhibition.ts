import { worldFetch } from './world-scope.ts';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { GamePhase } from '#models/league/league';
import type {
  ExhibitionPreview,
  ExhibitionSelection,
  ExhibitionSetup,
} from '#models/exhibition-setup';
import { leagueApiPath } from './league-path.ts';

export interface SavedGameRoute {
  readonly id: string;
  readonly source: 'league' | 'tournament' | 'scenario';
  readonly leagueId?: string;
}

export type SavedGameUpdate = Omit<ExhibitionUpdate, 'snapshot'> & {
  readonly allStar?: boolean;
  readonly snapshot: ExhibitionUpdate['snapshot'] | null;
  readonly phase?: GamePhase;
  readonly seasonNumber?: number;
  readonly logoId?: string | null;
  readonly accent?: import('#models/league/league').LeagueAccent;
  readonly color?: string;
  readonly preview?: import('#models/league/game-preview').LeagueGamePreview;
};

async function requestExhibition(path: string, init?: RequestInit): Promise<ExhibitionUpdate> {
  const response = await worldFetch(path, init);
  if (!response.ok) throw new Error(`Exhibition request failed (${response.status}).`);
  return response.json();
}

export function readExhibition(signal: AbortSignal, after?: number) {
  const query = after === undefined ? '' : `?after=${after}`;
  return requestExhibition(`/api/exhibition${query}`, { signal });
}

export async function readExhibitionSetup(signal: AbortSignal): Promise<ExhibitionSetup> {
  const response = await worldFetch('/api/exhibition/setup', { signal });
  if (!response.ok) throw new Error(`Exhibition setup request failed (${response.status}).`);
  return response.json();
}

export async function previewExhibition(
  selection: ExhibitionSelection,
  signal: AbortSignal,
): Promise<ExhibitionPreview> {
  const response = await worldFetch('/api/exhibition/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(selection),
    signal,
  });
  if (!response.ok) throw new Error(`Exhibition preview failed (${response.status}).`);
  return response.json();
}

export function startExhibition(selection?: ExhibitionSelection) {
  return requestExhibition('/api/exhibition/start', {
    method: 'POST',
    ...(selection && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selection),
    }),
  });
}

export function resetExhibition() {
  return requestExhibition('/api/exhibition/reset', { method: 'POST' });
}

export interface ScenarioSummary {
  readonly id: string;
  readonly label: string;
}

export async function readScenarios(signal: AbortSignal): Promise<ScenarioSummary[]> {
  const response = await worldFetch('/api/exhibition/scenarios', { signal });
  if (!response.ok) throw new Error(`Scenarios request failed (${response.status}).`);
  return response.json();
}

export function startScenario(id: string) {
  return requestExhibition(`/api/exhibition/scenarios/${encodeURIComponent(id)}/start`, {
    method: 'POST',
  });
}

export async function readSavedGame(
  { id, source, leagueId }: SavedGameRoute,
  signal: AbortSignal,
  after?: number,
): Promise<SavedGameUpdate | null> {
  const query = after === undefined ? '' : `?after=${after}`;
  const prefix =
    source === 'league'
      ? `${leagueApiPath(leagueId)}/games`
      : source === 'tournament'
        ? '/api/exhibition/tournament/games'
        : '/api/exhibition/scenarios';
  const response = await worldFetch(`${prefix}/${encodeURIComponent(id)}${query}`, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Game request failed (${response.status}).`);
  return response.json();
}
