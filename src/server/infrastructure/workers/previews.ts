import type { DatabaseSync } from 'node:sqlite';
import { object, invalid } from '#server/application/management/errors';
import { validateCreation } from '#server/application/management/creation/validation';
import {
  creationOptions,
  previewCreation,
  previewPlayer,
  previewTeam,
  regenerateCreationClub,
  regenerateCreationRosters,
} from '#server/application/management/creation/generation';
import { previewBulkPlayers } from '#server/application/management/players/bulk-player-draft';

export type PreviewRequest =
  | { kind: 'options' }
  | { kind: 'creation' | 'team' | 'club' | 'player' | 'rosters'; input: unknown }
  | { kind: 'bulk'; count: unknown; gender?: unknown };

interface PreviewResults {
  options: ReturnType<typeof creationOptions>;
  creation: ReturnType<typeof previewCreation>;
  team: ReturnType<typeof previewTeam>;
  club: ReturnType<typeof regenerateCreationClub>;
  rosters: ReturnType<typeof regenerateCreationRosters>;
  player: ReturnType<typeof previewPlayer>;
  bulk: ReturnType<typeof previewBulkPlayers>;
}
export type PreviewResult<T extends PreviewRequest> = PreviewResults[T['kind']];

export function executePreview<T extends PreviewRequest>(
  db: DatabaseSync,
  request: T,
): PreviewResult<T> {
  return preview(db, request) as PreviewResult<T>;
}

function preview(db: DatabaseSync, request: PreviewRequest): PreviewResults[keyof PreviewResults] {
  if (request.kind === 'options') return creationOptions(db);
  if (request.kind === 'bulk') return previewBulkPlayers(db, request.count, request.gender);
  if (request.kind === 'creation') return previewCreation(db, request.input);
  const row = object(request.input);
  const config = validateCreation(row.configuration);
  if (request.kind === 'rosters') return regenerateCreationRosters(db, config);
  if (request.kind === 'player') return previewPlayer(db, config, row.player);
  const team = config.teams.find(({ id }) => id === row.teamId);
  if (!team) invalid('Choose a staged club.');
  if (request.kind === 'club') return regenerateCreationClub(db, config, team);
  return previewTeam(db, config, team);
}
