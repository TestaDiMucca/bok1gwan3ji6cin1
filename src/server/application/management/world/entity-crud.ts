import { regenerateTeamArsenals } from '#server/application/management/players/generation/arsenals';
import type { DatabaseSync } from 'node:sqlite';
import { renameUmpire, saveUmpireAssignment } from '#server/baseball/umpires/management';
import { saveManagedManager } from '#server/application/management/managers/editor';
import { saveCoach, createManagedCoach, assignCoach } from '#server/baseball/coaching/editor';
import {
  saveUnsignedPlayer,
  rerollUnsignedPlayer,
  rerollUnsignedPlayerAbilities,
  retireUnsignedPlayer,
  draftPlayer,
} from '#server/application/management/players/player-directory';
import {
  saveManagedLeague,
  saveManagedTeam,
  createManagedLeague,
  createManagedTeam,
  removeLeague,
  removeTeam,
} from '#server/application/management/leagues/clubs';
import { addSetupPlayer } from '#server/application/management/players/team-setup';
import { requestPlayerRetirement } from '#server/application/management/players/retirement';
import { saveBulkPlayers } from '#server/application/management/players/bulk-player-draft';
import {
  saveDraft,
  addDraftDivision,
  publishDraft,
} from '#server/application/management/leagues/drafts';
import { checkPublicationPreview } from '#server/application/management/publication/preview';
import {
  savePlayer,
  rerollManagedPlayer,
  rerollManagedPlayerAbilities,
  reorderRoster,
  rerollManagedTeamAbilities,
  rerollManagedTeamQuirks,
  replacePlayer,
} from '#server/application/management/players/rosters';
import { activity } from '#server/application/management/accounts';
import { object } from '#server/application/management/errors';
import { createManagedManager } from '#server/application/management/managers/create';
import { storeCreation, deleteCreation } from '#server/application/management/creation/repository';
import { completeCreation } from '#server/application/management/creation/completion';
import {
  regenerateCityBusinesses,
  saveBusiness,
  readBusinesses,
} from '#server/world/city-economy/businesses';
import {
  saveSponsorshipOverride,
  clearSponsorshipOverride,
} from '#server/world/city-economy/sponsorships';
import { missing, conflict } from '#server/application/management/errors';
import { readCity } from '#server/world/cities/repository';
import { stageArtwork, saveUploadSettings } from '#server/application/management/artwork/artwork';
import { editClubBudget } from '#server/application/management/teams/budget-edit';
import { readTeamFarms, overrideFarmSwap } from '#server/baseball/farms/management';
import { regenerateFarmProspects } from '#server/baseball/farms/regenerate-prospects';
import {
  replaceAutomaticFarmWithAffiliate,
  removeExplicitFarmAffiliate,
} from '#server/baseball/farms/provisioning/default-farms';
import { invalid } from '#server/application/management/errors';
import { editCommissionerContract } from '#server/application/management/teams/commissioner-contracts';
import { backfillPlayerDefaults } from '#server/application/management/players/player-directory';
import { regenerateClubColors } from '#server/application/management/artwork/club-colors';
import { regenerateNeutralPlayerTraits } from '#server/application/management/players/player-traits';
import { backfillSecondaryPositions } from '#server/application/management/players/secondary-positions';
import { editLeaguePlayback } from '#server/application/management/leagues/playback-edit';
import {
  saveLeaguePlaybackSettings,
  savePlaybackSettings,
} from '#server/application/management/playback-settings';

interface EntityResults {
  'umpire-assign': ReturnType<typeof saveUmpireAssignment>;
  'umpire-rename': ReturnType<typeof renameUmpire>;
  coach: ReturnType<typeof saveCoach>;
  'coach-create': ReturnType<typeof createManagedCoach>;
  'coach-assign': ReturnType<typeof assignCoach>;
  'world-playback-settings': ReturnType<typeof savePlaybackSettings>;
  'league-playback-settings': ReturnType<typeof saveLeaguePlaybackSettings>;
  'league-playback': ReturnType<typeof editLeaguePlayback>;
  'legacy-publish': ReturnType<typeof publishDraft>;
  'player-defaults': { updated: number };
  'club-colors': { updated: number };
  'player-traits': { updated: number };
  'secondary-positions': { updated: number };
  'contract-assign': void;
  'contract-release': void;
  'farm-affiliation': ReturnType<typeof readTeamFarms>;
  'farm-swap': ReturnType<typeof readTeamFarms>;
  'farm-regenerate': { updated: number };
  budget: void;
  artwork: ReturnType<typeof stageArtwork>;
  'upload-settings': ReturnType<typeof saveUploadSettings>;
  'creation-save': ReturnType<typeof storeCreation>;
  'creation-delete': void;
  'creation-complete': ReturnType<typeof completeCreation>;
  'business-regenerate': ReturnType<typeof regenerateCityBusinesses>;
  business: ReturnType<typeof saveBusiness>;
  sponsorship: ReturnType<typeof saveSponsorshipOverride>;
  'sponsorship-delete': void;
  'manager-create': ReturnType<typeof createManagedManager>;
  'league-create': ReturnType<typeof createManagedLeague>;
  'league-delete': void;
  'team-create': ReturnType<typeof createManagedTeam>;
  'team-delete': ReturnType<typeof removeTeam>;
  'setup-player': ReturnType<typeof addSetupPlayer>;
  'retire-player': { retirementPending: boolean };
  bulk: ReturnType<typeof saveBulkPlayers>;
  manager: ReturnType<typeof saveManagedManager>;
  unsigned: ReturnType<typeof saveUnsignedPlayer>;
  'unsigned-reroll': ReturnType<typeof rerollUnsignedPlayer>;
  'unsigned-abilities': ReturnType<typeof rerollUnsignedPlayerAbilities>;
  'unsigned-retire': void;
  'unsigned-create': ReturnType<typeof draftPlayer>;
  league: ReturnType<typeof saveManagedLeague>;
  team: ReturnType<typeof saveManagedTeam>;
  draft: ReturnType<typeof saveDraft>;
  division: ReturnType<typeof addDraftDivision>;
  player: ReturnType<typeof savePlayer>;
  'player-reroll': ReturnType<typeof rerollManagedPlayer>;
  'player-abilities': ReturnType<typeof rerollManagedPlayerAbilities>;
  roster: ReturnType<typeof reorderRoster>;
  'team-abilities': ReturnType<typeof rerollManagedTeamAbilities>;
  'team-arsenals': ReturnType<typeof regenerateTeamArsenals>;
  'team-quirks': ReturnType<typeof rerollManagedTeamQuirks>;
  'replace-player': ReturnType<typeof replacePlayer>;
}

export type EntityCrud = { actor: string; id: string; input: unknown } & (
  | { kind: 'budget' | 'contract-assign' | 'contract-release'; accountId: string }
  | { kind: 'business'; businessId?: string }
  | { kind: 'sponsorship' | 'sponsorship-delete'; teamId: string }
  | {
      kind: Exclude<
        keyof EntityResults,
        | 'budget'
        | 'contract-assign'
        | 'contract-release'
        | 'business'
        | 'sponsorship'
        | 'sponsorship-delete'
        | 'player'
        | 'player-reroll'
        | 'player-abilities'
        | 'retire-player'
        | 'replace-player'
      >;
    }
  | {
      kind: 'player' | 'player-reroll' | 'player-abilities' | 'retire-player' | 'replace-player';
      player: string;
    }
);

function editFarm(db: DatabaseSync, command: EntityCrud) {
  const body = object(command.input);
  if (command.kind === 'farm-affiliation') {
    if (
      typeof body.parentId !== 'string' ||
      !Number.isSafeInteger(body.revision) ||
      (body.affiliateId !== null && typeof body.affiliateId !== 'string')
    )
      invalid('Choose valid farm clubs and refresh their revisions.');
    if (body.affiliateId === null)
      removeExplicitFarmAffiliate(db, body.parentId, Number(body.now), Number(body.revision));
    else
      replaceAutomaticFarmWithAffiliate(
        db,
        body.parentId,
        String(body.affiliateId),
        Number(body.revision),
      );
    activity(db, command.actor, 'Changed farm affiliation', body.parentId);
    return readTeamFarms(db, body.parentId);
  }
  if (
    typeof body.parentPlayerId !== 'string' ||
    typeof body.farmPlayerId !== 'string' ||
    typeof body.operationKey !== 'string' ||
    !body.operationKey.trim() ||
    typeof body.accountId !== 'string'
  )
    invalid('Choose both players and a move operation key.');
  const link = readTeamFarms(db, command.id).links.find(
    ({ parentId, farmId, active }) => active && (parentId === command.id || farmId === command.id),
  );
  if (!link) conflict('This club has no active farm link.');
  overrideFarmSwap(db, {
    parentTeamId: link.parentId,
    farmTeamId: link.farmId,
    parentPlayerId: body.parentPlayerId,
    farmPlayerId: body.farmPlayerId,
    operationKey: `farm-override:${body.accountId}:${body.operationKey}`,
    now: Number(body.now),
  });
  activity(db, command.actor, 'Changed farm assignments', `${link.parentName} · ${link.farmName}`);
  return readTeamFarms(db, command.id);
}
export type EntityCrudResult<T extends EntityCrud> = EntityResults[T['kind']];

function regenerateProspects(db: DatabaseSync, id: string, input: unknown, actor: string) {
  const farmId = object(input).farmId;
  if (typeof farmId !== 'string') invalid('Choose a farm assignment.');
  const result = regenerateFarmProspects(db, id, farmId);
  activity(db, actor, 'Regenerated farm prospects', `${id} · ${result.updated}`);
  return result;
}

function editBusiness(
  db: DatabaseSync,
  id: string,
  command: Extract<EntityCrud, { kind: 'business' }>,
) {
  if (!readCity(db, id)) missing('City not found.');
  if (command.businessId && !readBusinesses(db, id).some((item) => item.id === command.businessId))
    conflict('This business has moved. Reload it before saving.');
  return saveBusiness(
    db,
    command.businessId,
    command.businessId ? command.input : { ...object(command.input), cityId: id },
    Date.now(),
  );
}

function editSponsorship(
  db: DatabaseSync,
  cityId: string,
  command: Extract<EntityCrud, { teamId: string }>,
) {
  if (!db.prepare('SELECT 1 FROM teams WHERE id=? AND city_id=?').get(command.teamId, cityId))
    missing('Club not found in this city.');
  if (command.kind === 'sponsorship')
    return saveSponsorshipOverride(db, command.teamId, command.input, Date.now());
  clearSponsorshipOverride(db, command.teamId, Number(object(command.input).ordinal));
}

export function applyEntityCrud(db: DatabaseSync, command: EntityCrud): unknown {
  const { id, input, actor } = command;
  const log = (action: string, subject = id) => activity(db, actor, action, subject);
  switch (command.kind) {
    case 'world-playback-settings': {
      const result = savePlaybackSettings(db, input as Parameters<typeof savePlaybackSettings>[1]);
      log('Updated playback settings', 'World');
      return result;
    }
    case 'coach': {
      const result = saveCoach(db, id, input);
      log('Edited coach');
      return result;
    }
    case 'coach-create': {
      const result = createManagedCoach(db, input);
      log('Created coach', result.id);
      return result;
    }
    case 'coach-assign': {
      const result = assignCoach(db, input);
      log('Changed coaching assignment');
      return result;
    }
    case 'league-playback':
      return editLeaguePlayback(db, id, input, actor);
    case 'legacy-publish': {
      const row = object(input);
      const now = Date.now();
      if (typeof row.previewKey === 'string')
        checkPublicationPreview(db, id, now, null, row.previewKey);
      const result = publishDraft(db, id, row.revision, row.partnerRevision, now);
      log('Published season');
      return result;
    }
    case 'budget':
      return editClubBudget(db, id, input, actor, command.accountId);
    case 'farm-regenerate':
      return regenerateProspects(db, id, input, actor);
    case 'artwork':
      return stageArtwork(db, input);
    case 'upload-settings': {
      const result = saveUploadSettings(db, input);
      log('Updated upload settings', 'World');
      return result;
    }
    case 'creation-save': {
      const row = object(input);
      return storeCreation(db, id, row.revision, row.configuration);
    }
    case 'creation-delete':
      deleteCreation(db, id, object(input).revision);
      return;
    case 'creation-complete': {
      const result = completeCreation(db, id, input);
      log('Completed league setup', result.id);
      return result;
    }
    case 'business-regenerate':
      return regenerateCityBusinesses(db, id, Date.now());
    case 'business':
      return editBusiness(db, id, command);
    case 'sponsorship':
    case 'sponsorship-delete':
      return editSponsorship(db, id, command);

    default:
      return applyClubCrud(db, command);
  }
}

function applyClubCrud(db: DatabaseSync, command: EntityCrud): unknown {
  const { id, input, actor } = command;
  const log = (action: string, subject = id) => activity(db, actor, action, subject);
  switch (command.kind) {
    case 'umpire-rename': {
      const result = renameUmpire(db, id, input);
      log('Edited umpire chief');
      return result;
    }
    case 'umpire-assign': {
      const result = saveUmpireAssignment(db, id, input);
      log('Changed umpire assignment');
      return result;
    }
    case 'league-playback-settings': {
      const result = saveLeaguePlaybackSettings(
        db,
        id,
        input as Parameters<typeof saveLeaguePlaybackSettings>[2],
      );
      log('Updated playback settings', result.name);
      return result;
    }
    case 'contract-assign':
    case 'contract-release':
      return editCommissionerContract(
        db,
        id,
        input,
        { id: command.accountId, username: actor },
        command.kind === 'contract-assign' ? 'assign' : 'release',
      );
    case 'farm-affiliation':
    case 'farm-swap':
      return editFarm(db, command);
    case 'manager-create': {
      const result = createManagedManager(db, input);
      log('Created manager', result.id);
      return result;
    }
    case 'league-create': {
      const result = createManagedLeague(db, input);
      log('Created league', result.name);
      return result;
    }
    case 'league-delete': {
      const revision = object(input).revision;
      const action = removeLeague(db, id, revision);
      log(action);
      return;
    }
    case 'team-create': {
      const result = createManagedTeam(db, id, input);
      log('Created club', result.name);
      return result;
    }
    case 'team-delete': {
      const result = removeTeam(db, id, object(input).revision);
      log(result.archived ? 'Archived club for next season' : 'Deleted club');
      return result;
    }
    case 'setup-player': {
      const result = addSetupPlayer(db, id, input);
      log('Added setup player', result.id);
      return result;
    }
    case 'retire-player':
      requestPlayerRetirement(db, id, command.player, input);
      log('Requested player retirement', command.player);
      return {
        retirementPending: Boolean(
          db
            .prepare('SELECT 1 FROM pending_player_retirements WHERE player_id=?')
            .get(command.player),
        ),
      };
    case 'bulk':
      return saveBulkPlayers(db, input, actor);
    case 'replace-player': {
      const result = replacePlayer(db, id, command.player, input);
      log('Retired or replaced player', command.player);
      return result;
    }
    case 'manager': {
      const result = saveManagedManager(db, id, input);
      log('Edited manager');
      return result;
    }

    default:
      return applyPlayerCrud(db, command);
  }
}

function applyPlayerCrud(db: DatabaseSync, command: EntityCrud): unknown {
  const { id, input, actor } = command;
  const log = (action: string, subject = id) => activity(db, actor, action, subject);
  switch (command.kind) {
    case 'player-defaults':
    case 'club-colors':
    case 'player-traits':
    case 'secondary-positions': {
      const operations = {
        'player-defaults': [backfillPlayerDefaults, 'Filled blank player fields'],
        'club-colors': [regenerateClubColors, 'Regenerated club colors'],
        'player-traits': [regenerateNeutralPlayerTraits, 'Regenerated neutral player traits'],
        'secondary-positions': [backfillSecondaryPositions, 'Backfilled secondary positions'],
      } as const;
      const [run, action] = operations[command.kind];
      const updated = run(db);
      log(action, String(updated));
      return { updated };
    }
    case 'unsigned':
    case 'unsigned-reroll':
    case 'unsigned-abilities': {
      const saves = {
        unsigned: saveUnsignedPlayer,
        'unsigned-reroll': rerollUnsignedPlayer,
        'unsigned-abilities': rerollUnsignedPlayerAbilities,
      };
      const actions = {
        unsigned: 'Updated unsigned player',
        'unsigned-reroll': 'Re-rolled player',
        'unsigned-abilities': 'Re-rolled player abilities',
      };
      const result = saves[command.kind](db, id, input);
      log(actions[command.kind], result.id);
      return result;
    }
    case 'unsigned-retire':
      retireUnsignedPlayer(db, id, input);
      log('Retired player');
      return;
    case 'unsigned-create': {
      const result = draftPlayer(db, input);
      log('Drafted unsigned player', result.id);
      return result;
    }
    default:
      return applyRosterCrud(db, command);
  }
}

function applyRosterCrud(db: DatabaseSync, command: EntityCrud): unknown {
  const { id, input, actor } = command;
  const log = (action: string, subject = id) => activity(db, actor, action, subject);
  switch (command.kind) {
    case 'team-arsenals': {
      const result = regenerateTeamArsenals(db, id, input);
      if (object(input).preview !== true) log('Regenerated team pitch arsenals');
      return result;
    }
    case 'team-abilities':
    case 'team-quirks': {
      const result =
        command.kind === 'team-abilities'
          ? rerollManagedTeamAbilities(db, id, input)
          : rerollManagedTeamQuirks(db, id, input);
      log(command.kind === 'team-abilities' ? 'Re-rolled team abilities' : 'Re-rolled team quirks');
      return result;
    }
    case 'league': {
      const result = saveManagedLeague(db, id, input);
      log('Updated league', result.name);
      return result;
    }
    case 'team': {
      const result = saveManagedTeam(db, id, input);
      log('Updated club', result.name);
      return result;
    }
    case 'draft': {
      const result = saveDraft(db, id, input);
      log('Updated season draft');
      return result;
    }
    case 'division': {
      const result = addDraftDivision(db, id, input);
      log('Added draft division');
      return result;
    }
    case 'roster': {
      const result = reorderRoster(db, id, input);
      log('Reordered roster');
      return result;
    }
    case 'player':
    case 'player-reroll':
    case 'player-abilities': {
      const save =
        command.kind === 'player'
          ? savePlayer
          : command.kind === 'player-reroll'
            ? rerollManagedPlayer
            : rerollManagedPlayerAbilities;
      const result = save(db, id, command.player, input);
      log(
        command.kind === 'player'
          ? 'Updated player'
          : command.kind === 'player-reroll'
            ? 'Re-rolled player'
            : 'Re-rolled player abilities',
        result.id,
      );
      return result;
    }
    default:
      throw new Error('Unknown entity operation.');
  }
}
