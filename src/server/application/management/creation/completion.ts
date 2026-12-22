import { ensureUmpirePool } from '#server/baseball/umpires/crews';
import { ensurePresident } from '#server/baseball/league/governance/profiles';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { defaultLetterLogo } from '#server/application/management/artwork/letter-logo';
import { randomUUID } from 'node:crypto';
import { initializeTeamFinance } from '#server/baseball/offseason/finance/bootstrap';
import type { DatabaseSync } from 'node:sqlite';
import type { CreationTeam, LeagueCreation } from '#models/league/creation';
import { cityCanHost } from '#models/league/classification';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid, object, validateText } from '#server/application/management/errors';
import { randomFor } from '#helpers/generation/selection';
import { resolveGroupedLocale } from '#helpers/generation/locale-groups';
import { readCity, readWorldSettings } from '#server/application/management/world/world';
import { managedLeague } from '#server/application/management/leagues/drafts';
import { readDraft, writeDraft } from '#server/application/management/leagues/drafts';
import { compatibleLeagueDraft } from '#server/application/management/leagues/compatible';
import {
  createClubManagers,
  clubManagerOptions,
} from '#server/baseball/league/managers/assignments';
import { artworkSelection } from '#server/application/management/artwork/artwork';
import {
  validateActiveRoster,
  validatePlayerProfile,
} from '#server/application/management/players/rosters';
import { unsignedPlayer } from '#server/application/management/players/player-directory';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';
import { associatePlayer } from '#server/baseball/players/memberships';
import { validateCalendarOptions } from '#server/baseball/league/season-publication';
import { readCreation, storeCreation } from './repository.ts';
import { assertPlayerEligible, setPlayerEcosystems } from '#server/baseball/players/ecosystems';
import { validateCreation } from './validation.ts';
import { parkForTeam, readPark, parkInput } from '#server/world/cities/parks/repository';
import { generateParkProposal } from '#data/generation/park-venues';
import { isEligibleIsles, seasonPresetOptions } from '#helpers/league-season-eligibility';
import { setupPlayerAvailable } from './player-pool.ts';

function validateSetup(db: DatabaseSync, config: LeagueCreation) {
  validateText(config.name, 'league name');
  validateWorldVersion(db, config);
  const sizes = config.divisions.map(
    (division) => config.teams.filter((team) => team.divisionId === division.id).length,
  );
  const isles = isEligibleIsles(sizes);
  if (
    sizes.length < 1 ||
    sizes.some((size) => size < 1 || size > 12) ||
    config.teams.length < 4 ||
    (config.teams.length % 2 !== 0 && Boolean(config.season.partner)) ||
    !seasonPresetOptions(sizes, Boolean(config.season.partner)).includes(config.season.preset) ||
    (isles && config.season.mode === 'real-time')
  )
    invalid(
      'Choose a supported season format for one to four nonempty divisions and 4 to 24 clubs.',
    );
  validateSelections(db, config);
  const usedManagers = new Set<string>(),
    abbreviations = new Set<string>();
  for (const division of config.divisions) validateText(division.name, 'division name');
  for (const team of config.teams) {
    validateHost(db, team, config);
    reserveAbbreviation(db, abbreviations, team.abbreviation);
    if (team.managerId) {
      if (usedManagers.has(team.managerId)) invalid('Select a different manager for each club.');
      usedManagers.add(team.managerId);
    }
  }
  validatePartner(db, config, sizes);
  try {
    validateCalendarOptions({
      seed: config.season.seed,
      preset: config.season.preset,
      mode: config.season.mode,
      openingDate: config.season.openingDate || undefined,
      calendarTimeZone: hostTimeZone(),
    });
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'Choose a valid calendar.');
  }
}

function validateSelections(db: DatabaseSync, config: LeagueCreation) {
  const usedPeople = new Set<string>();
  for (const team of config.teams) {
    for (const player of team.players) {
      const id = player.kind === 'existing' ? player.playerId : player.key;
      if (usedPeople.has(id)) invalid('A person can appear on only one staged roster.');
      usedPeople.add(id);
      if (
        player.kind === 'generated' &&
        config.ecosystem === 'women' &&
        player.profile.gender !== 'F'
      )
        invalid('Regenerate the roster for the women’s ecosystem.');
      if (
        player.kind === 'existing' &&
        (!setupPlayerAvailable(db, player.playerId) ||
          !db
            .prepare('SELECT 1 FROM player_ecosystems WHERE player_id=? AND ecosystem=?')
            .get(player.playerId, config.ecosystem ?? 'men') ||
          (config.ecosystem === 'women' &&
            !db
              .prepare("SELECT 1 FROM players WHERE id=? AND json_extract(player,'$.gender')='F'")
              .get(player.playerId)) ||
          db.prepare('SELECT revision FROM players WHERE id=?').get(player.playerId)?.revision !==
            player.revision)
      )
        conflict(
          `Unsigned player ${player.name} is no longer available. Refresh the setup choices.`,
        );
    }
  }
}
function validateHost(db: DatabaseSync, team: CreationTeam, config: LeagueCreation) {
  validateText(team.name, 'club name');
  validateText(team.park, 'ballpark');
  if (!/^[A-Z0-9]{2,8}$/.test(team.abbreviation))
    invalid('Use 2–8 letters or digits for the abbreviation.');
  const city = readCity(db, team.cityId);
  if (!city || !cityCanHost(config.classification, city.hostTier))
    invalid(`Choose an eligible city for ${team.name}.`);
  if (city.revision !== team.cityRevision)
    conflict(`The host city for ${team.name} changed. Refresh the setup choices.`);
  validateParkSelection(db, team, city, config.seed);
  validateManagerSelection(db, team);
}

function validateParkSelection(
  db: DatabaseSync,
  team: CreationTeam,
  city: NonNullable<ReturnType<typeof readCity>>,
  seed: number,
) {
  if (team.parkId) {
    const park = readPark(db, team.parkId);
    if (!park || park.cityId !== city.id || park.revision !== team.parkRevision)
      conflict(`The selected park for ${team.name} changed. Refresh the setup choices.`);
    if (park.name !== team.park)
      conflict(`The selected park for ${team.name} was renamed. Refresh the setup choices.`);
  } else {
    const proposal =
      team.parkProposal ??
      generateParkProposal(city.tier, randomFor(seed, `park-walls/${team.id}`), {
        world: String(seed),
        park: team.id,
      });
    const park = parkInput(db, city.id, {
      name: team.park,
      capacity: proposal.capacity,
      wallDistances: proposal.wallDistances,
      wallHeights: proposal.wallHeights,
      quirks: proposal.quirks,
    });
    if (park.tier !== proposal.tier)
      invalid(`The proposed park tier for ${team.name} does not match its capacity.`);
  }
}

function validateManagerSelection(db: DatabaseSync, team: CreationTeam) {
  if (team.managerId) {
    const manager = db.prepare('SELECT revision FROM managers WHERE id=?').get(team.managerId);
    if (
      manager?.revision !== team.managerRevision ||
      !clubManagerOptions(db, '').some(({ id }) => id === team.managerId)
    )
      conflict(
        `The selected manager for ${team.name} is no longer available. Refresh the setup choices.`,
      );
  }
}
function validatePartner(db: DatabaseSync, config: LeagueCreation, sizes: number[]) {
  if (!config.season.partner) return;
  const partner = compatibleLeagueDraft(db, config.season.partner);
  if (!partner || partner.revision !== config.partnerRevision)
    conflict('The partner draft changed. Refresh its choices before completing setup.');
  const size = partner.template === 'coastal' ? 6 : 5;
  const matchingDivisions =
    partner.template === 'isles'
      ? sizes.length === 1 && sizes[0] === partner.clubCount
      : sizes.length === 2 && sizes.every((count) => count === size);
  if (
    !matchingDivisions ||
    config.season.preset !== 'full' ||
    config.season.mode !== partner.mode ||
    (config.season.mode !== 'monthly' && config.season.openingDate !== partner.openingDate)
  )
    invalid('Pair compatible full leagues on matching calendars.');
}

function storeTeam(
  db: DatabaseSync,
  divisionId: string,
  ordinal: number,
  team: CreationTeam,
  config: LeagueCreation,
) {
  const id = randomUUID();
  const city = readCity(db, team.cityId)!;
  const proposal =
    team.parkProposal ??
    generateParkProposal(city.tier, randomFor(config.seed, `park-walls/${team.id}`), {
      world: String(config.seed),
      park: team.id,
    });
  const park = parkForTeam(
    db,
    city.id,
    team.park,
    config.classification,
    id,
    team.parkId,
    proposal,
    team.parkRevision,
  );
  const logo =
    artworkSelection(db, 'logo', team.logoId, null) ??
    (config.defaultLetterLogos ? defaultLetterLogo(db, team.name) : null);
  db.prepare(
    `INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style,time_zone,city_id,primary_color,secondary_color,motto,logo_id,cap_style,jersey_style,park_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    divisionId,
    ordinal,
    team.name,
    city.name,
    team.abbreviation,
    team.style,
    hostTimeZone(),
    city.id,
    team.primaryColor,
    team.secondaryColor,
    team.motto,
    logo,
    team.capStyle,
    team.jerseyStyle,
    park.id,
  );
  const generatedManagerId = createClubManagers(
    db,
    id,
    config.seed,
    resolveGroupedLocale(config.locale, config.seed, `${team.id}/manager-locale`),
  );
  for (const player of team.players) {
    if (player.kind === 'existing') {
      const source = unsignedPlayer(db, player.playerId);
      if (source.revision !== player.revision || source.role !== player.role || source.retired)
        conflict(`Selected player ${player.name} changed or is no longer available.`);
      assertPlayerEligible(db, source.id, id);
      associatePlayer(db, source.id, id, player.slot);
    } else {
      const personId = randomUUID();
      const profile = validatePlayerProfile(
        db,
        personId,
        player.role,
        player.profile,
        player.profile,
      );
      db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
        personId,
        player.role,
        JSON.stringify(profile),
      );
      setPlayerEcosystems(db, personId, [config.ecosystem ?? 'men']);
      refreshPlayerDirectoryKeys(db, personId, player.role, profile);
      initializePlayerCivicFavorites(db, [personId]);
      db.prepare('INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,?,?)').run(
        personId,
        id,
        player.role,
        player.slot,
      );
      initializeReadiness(db, personId, config.classification, false, player.key);
    }
  }
  validateActiveRoster(db, id);
  initializeTeamFinance(db, id);
  if (config.classification === 'sun' || config.classification === 'earth')
    ensureDefaultFarm(db, id);
  return { id, cityId: city.id, managerId: team.managerId ?? generatedManagerId };
}

/** Setup, claims, children and the completion receipt commit together. Publication is separate. */
export function completeCreation(db: DatabaseSync, draftId: string, input: unknown) {
  const row = object(input);
  const config = validateCreation(row.configuration);
  return inTransaction(db, () => {
    const exists = db.prepare('SELECT id FROM league_creation_drafts WHERE id=?').get(draftId);
    if (exists) {
      const previous = readCreation(db, draftId);
      if (previous.completedLeagueId) {
        if (JSON.stringify(previous.configuration) !== JSON.stringify(config))
          conflict('This setup was already completed.');
        return managedLeague(db, previous.completedLeagueId);
      }
    }
    const saved = storeCreation(db, draftId, row.revision, config);
    validateSetup(db, config);
    const id = randomUUID();
    const logo = artworkSelection(db, 'logo', config.logoId, null);
    db.prepare(
      'INSERT INTO leagues(id,name,accent,color,classification,motto,logo_id,portrait_caps,letter_logos,ecosystem) VALUES(?,?,?,?,?,?,?,?,?,?)',
    ).run(
      id,
      config.name,
      config.accent,
      config.color,
      config.classification,
      config.motto,
      logo,
      Number(config.portraitCaps),
      Number(config.defaultLetterLogos ?? false),
      config.ecosystem ?? 'men',
    );
    ensurePresident(db, id);
    ensureUmpirePool(db, id);
    const divisions = config.divisions.map((division, index) => {
      const divisionId = randomUUID();
      db.prepare('INSERT INTO divisions(id,league_id,name,ordinal) VALUES(?,?,?,?)').run(
        divisionId,
        id,
        division.name,
        index + 1,
      );
      const teams = config.teams
        .filter((team) => team.divisionId === division.id)
        .map((team, slot) => storeTeam(db, divisionId, slot + 1, team, config));
      return { id: divisionId, name: division.name, teams };
    });
    writeDraft(db, id, 0, { ...config.season, divisions });
    if (config.season.partner) {
      const partner = readDraft(db, config.season.partner);
      writeDraft(db, config.season.partner, config.partnerRevision, {
        ...partner.draft,
        partner: id,
      });
    }
    db.prepare(
      'UPDATE league_creation_drafts SET completed_league_id=? WHERE id=? AND revision=?',
    ).run(id, draftId, saved.revision);
    return managedLeague(db, id);
  });
}

function validateWorldVersion(db: DatabaseSync, config: LeagueCreation) {
  if (config.worldRevision !== readWorldSettings(db).revision)
    conflict('World settings changed. Refresh the setup choices and try again.');
}

function reserveAbbreviation(db: DatabaseSync, used: Set<string>, abbreviation: string) {
  if (
    used.has(abbreviation) ||
    db.prepare('SELECT 1 FROM teams WHERE abbreviation=?').get(abbreviation)
  )
    invalid('That club abbreviation is already used.');
  used.add(abbreviation);
}
