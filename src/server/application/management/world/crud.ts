import type { DatabaseSync } from 'node:sqlite';
import { createCivicFigure, saveCivicFigure } from '#server/world/civic/repository';
import { cancelCityEvent, createCityEvent } from '#server/world/civic-economy/events';
import { saveRegion } from '#server/world/cities/regions/regions';
import { reprocessRegions } from '#server/world/cities/regions/reprocess';
import { mergeRegions } from '#server/world/cities/regions/merge';
import {
  assignTeamToPark,
  createPark,
  deletePark,
  savePark,
} from '#server/world/cities/parks/repository';
import { deleteCity, saveCity, saveWorld } from './world.ts';
import { activity } from '#server/application/management/accounts';
import { savePlayerTime } from '#server/baseball/players/time/admin';

export type WorldCrud = { actor: string } & (
  | { kind: 'figure-create'; input: unknown }
  | { kind: 'figure'; id: string; input: unknown }
  | { kind: 'player-time'; id: string; input: unknown }
  | { kind: 'event-create'; city: string; input: unknown }
  | { kind: 'event-cancel'; city: string; id: string }
  | { kind: 'world'; input: unknown }
  | { kind: 'region'; id: string; input: unknown }
  | { kind: 'regions-reprocess' }
  | { kind: 'regions-merge'; input: unknown }
  | { kind: 'city'; id?: string; input: unknown }
  | { kind: 'city-delete'; id: string; revision: number }
  | { kind: 'park-create'; city: string; input: unknown }
  | { kind: 'park'; city: string; id: string; input: unknown }
  | { kind: 'park-delete'; city: string; id: string; revision: number }
  | { kind: 'park-team'; city: string; id: string; input: { teamId: string; revision: number } }
);

interface CrudResults {
  'figure-create': ReturnType<typeof createCivicFigure>;
  figure: ReturnType<typeof saveCivicFigure>;
  'player-time': ReturnType<typeof savePlayerTime>;
  'event-create': ReturnType<typeof createCityEvent>;
  'event-cancel': ReturnType<typeof cancelCityEvent>;
  world: ReturnType<typeof saveWorld>;
  region: ReturnType<typeof saveRegion>;
  'regions-reprocess': ReturnType<typeof reprocessRegions>;
  'regions-merge': ReturnType<typeof mergeRegions>;
  city: ReturnType<typeof saveCity>;
  'city-delete': void;
  'park-create': ReturnType<typeof createPark>;
  park: ReturnType<typeof savePark>;
  'park-delete': void;
  'park-team': { ok: true };
}
export type WorldCrudResult<T extends WorldCrud> = CrudResults[T['kind']];

export function applyWorldCrud(
  db: DatabaseSync,
  command: WorldCrud,
): CrudResults[keyof CrudResults] {
  const log = (action: string, subject: string) => activity(db, command.actor, action, subject);
  switch (command.kind) {
    case 'figure-create': {
      const result = createCivicFigure(db, command.input);
      log('Created civic figure', result.name);
      return result;
    }
    case 'player-time':
      return savePlayerTime(db, command.id, command.input, command.actor);
    case 'figure': {
      const result = saveCivicFigure(db, command.id, command.input);
      log('Updated civic figure', result.name);
      return result;
    }
    case 'event-create':
      return createCityEvent(db, command.city, command.input);
    case 'event-cancel':
      return cancelCityEvent(db, command.city, command.id);
    case 'world': {
      const result = saveWorld(db, command.input);
      log('Updated world', result.name);
      return result;
    }
    case 'region': {
      const result = saveRegion(db, command.id, command.input);
      log('Updated region', result.name);
      return result;
    }
    case 'regions-reprocess': {
      const result = reprocessRegions(db);
      log('Reprocessed regions', `${result.regions} regions · ${result.cities} cities`);
      return result;
    }
    case 'regions-merge': {
      const result = mergeRegions(db, command.input);
      log('Combined regions', result.name);
      return result;
    }
    case 'city': {
      const result = saveCity(db, command.id, command.input);
      log(command.id ? 'Updated city' : 'Created city', result!.name);
      return result;
    }
    case 'city-delete':
      deleteCity(db, command.id, command.revision);
      log('Deleted city', command.id);
      return;
    case 'park-create': {
      const result = createPark(db, command.city, command.input);
      log('Created park', `${result.name} · ${command.city}`);
      return result;
    }
    case 'park': {
      const result = savePark(db, command.city, command.id, command.input);
      log('Updated park', result.name);
      return result;
    }
    case 'park-delete':
      deletePark(db, command.city, command.id, command.revision);
      log('Deleted park', command.id);
      return;
    case 'park-team':
      assignTeamToPark(db, command.city, command.id, command.input);
      log('Assigned team to park', command.input.teamId);
      return { ok: true };
  }
}
