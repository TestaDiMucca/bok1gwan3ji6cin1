import { ensureUmpirePool } from '#server/baseball/umpires/crews';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { defaultLetterLogo } from '#server/application/management/artwork/letter-logo';
import { isLetterLogo } from '#helpers/letter-logo';
import { cityCanHost, type LeagueClass } from '#models/league/classification';
import { closeClubFinance } from '#server/baseball/offseason/finance/maintenance';
import { changeClassification, parseClass, parseMotto } from './classification.ts';
import { detachClubInjuries } from '#server/baseball/players/injury-membership';
import {
  clubManagerOptionsForClubs,
  clubManagerOptions,
  createClubManagers,
} from '#server/baseball/league/managers/assignments';
import { clubStyles } from '#data/generation/league-defaults';
import { pickAbbreviation } from '#helpers/generation/abbreviation';
import { generateClubColors } from '#data/generation/club-colors';
import { artworkSelection } from '#server/application/management/artwork/artwork';
import { pick, randomFor, sampleDistinct } from '#helpers/generation/selection';
import { localizedClubNamesFor } from '#data/generation/localized-club-names';
import { clubNicknameWithAdjective } from '#server/world/seeding/club-name';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedTeam } from '#models/management';
import type { ClubStyle } from '#models/league/league';
import { capStyles, jerseyStyles } from '#models/artwork';
import { generateLeague } from '#server/world/seeding/league';
import { generateWorldRoster } from '#server/world/seeding/players/world-roster';
import { poolGeneratedRoster } from '#server/application/management/creation/pooled-roster';
import { insertRosterPlayers } from '#server/world/seeding/players/store-roster';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { managedLeague, readDraft, writeDraft } from './drafts.ts';
import {
  previewNames,
  readCity,
  readWorldSettings,
} from '#server/application/management/world/world';
import { leagueCities } from './league-cities.ts';
import { compatibleLeagueDraft } from './compatible.ts';
import { parkForTeam, readPark } from '#server/world/cities/parks/repository';
import { isEligibleIsles } from '#helpers/league-season-eligibility';
import { readClosure } from '#server/application/management/closures';
import { parseEcosystem, validateLeagueEcosystem } from '#server/baseball/players/ecosystems';
import { ensurePresident } from '#server/baseball/league/governance/profiles';
import { replaceDefaultSeasonLogo } from '#server/baseball/league/history/season-branding';

const clubQuery = `SELECT t.id,t.name,t.abbreviation,coalesce(p.name,'') AS park,t.park_id AS parkId,p.revision AS parkRevision,
  t.city_id AS cityId,t.primary_color AS primaryColor,
  t.secondary_color AS secondaryColor,t.logo_id AS logoId,t.revision,d.league_id AS leagueId,l.portrait_caps AS portraitCaps,l.letter_logos AS defaultLetterLogos,
  t.cap_style AS capStyle,t.jersey_style AS jerseyStyle,t.motto,l.classification,l.archived AS leagueArchived,
  EXISTS(SELECT 1 FROM club_budgets b WHERE b.team_id=t.id AND b.closed_reason IS NOT NULL) AS financeClosed,
  (l.class_locked=0) AS setupOpen
  FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
  LEFT JOIN world_parks p ON p.id=t.park_id`;

export function managedTeams(db: DatabaseSync, leagueId: string): ManagedTeam[] {
  const rows = db
    .prepare(`${clubQuery} WHERE d.league_id=? AND l.competition_kind='ordinary' ORDER BY t.name`)
    .all(leagueId);
  const options = clubManagerOptionsForClubs(
    db,
    rows.map(({ id }) => String(id)),
  );
  return rows.map(
    (row) =>
      ({
        ...row,
        closure: readClosure(db, 'team', String(row.id)),
        closed: Boolean(row.leagueArchived) || Boolean(row.financeClosed),
        managerOptions: options.get(String(row.id))!,
        portraitCaps: Boolean(row.portraitCaps),
        defaultLetterLogos: Boolean(row.defaultLetterLogos),
        setupOpen: Boolean(row.setupOpen),
      }) as unknown as ManagedTeam,
  );
}

export function managedTeam(db: DatabaseSync, id: string): ManagedTeam {
  const team = db.prepare(`${clubQuery} WHERE t.id=? AND l.competition_kind='ordinary'`).get(id) as
    ManagedTeam | undefined;
  if (!team) missing('Club not found.');
  return {
    ...team,
    closure: readClosure(db, 'team', id),
    closed:
      Boolean((team as ManagedTeam & { leagueArchived?: number }).leagueArchived) ||
      Boolean((team as ManagedTeam & { financeClosed?: number }).financeClosed),
    portraitCaps: Boolean(team.portraitCaps),
    defaultLetterLogos: Boolean(team.defaultLetterLogos),
    setupOpen: Boolean(team.setupOpen),
    managerOptions: clubManagerOptions(db, id),
  };
}

export function managedLeagues(db: DatabaseSync) {
  return db
    .prepare("SELECT id FROM leagues WHERE competition_kind='ordinary' ORDER BY name")
    .all()
    .map(({ id }) => managedLeague(db, String(id)));
}

export function createManagedLeague(db: DatabaseSync, input: unknown) {
  const row = object(input);
  if (row.template !== 'continental' && row.template !== 'coastal' && row.template !== 'empty')
    invalid('Choose a league template.');
  const seed = row.seed === undefined ? randomInt(0, 2 ** 32) : Number(row.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    invalid('Seed must be an unsigned 32-bit integer.');
  const locale = typeof row.locale === 'string' ? row.locale : 'en-US';
  const classification = parseClass(row.classification);
  const ecosystem = parseEcosystem(row.ecosystem);
  const motto = parseMotto(row.motto);
  const settings = readWorldSettings(db, true);
  const generated = generateLeague({
    seed,
    preset: 'full',
    league: row.template === 'coastal' ? 'coastal' : 'continental',
  });
  const clubCount =
    row.template === 'empty'
      ? 0
      : generated.divisions.reduce((total, division) => total + division.teams.length, 0);
  const cityCount = parseCityCount(row.cityCount, clubCount);
  const divisionNames = parseDivisionNames(
    row.divisionNames,
    generated.divisions.map(({ name }) => name),
  );
  const name =
    row.name === ''
      ? previewNames(settings, seed, locale)[0].league
      : validateText(row.name, 'league name');
  const id = randomUUID();
  const leagueColor =
    row.color === undefined
      ? generated.accent === 'coast'
        ? '#285d83'
        : '#295444'
      : color(row.color);
  return inTransaction(db, () => {
    const { partnerId, partner } = creationPartner(db, row);
    db.prepare(
      'INSERT INTO leagues(id,name,accent,color,classification,motto,ecosystem) VALUES (?,?,?,?,?,?,?)',
    ).run(id, name, generated.accent ?? 'forest', leagueColor, classification, motto, ecosystem);
    ensureUmpirePool(db, id);
    ensurePresident(db, id);
    const initial = readDraft(db, id);
    const cities = leagueCities(
      db,
      settings,
      Math.max(cityCount, clubCount ? 1 : 0),
      seed,
      locale,
      classification,
    );
    const nicknames = sampleDistinct(
      localizedClubNamesFor(locale),
      clubCount,
      randomFor(seed, 'localized-clubs'),
    );
    const divisions = createDivisions(
      db,
      id,
      generated.divisions,
      divisionNames,
      cities,
      nicknames,
      seed,
      locale,
      classification,
    );
    writeDraft(db, id, initial.revision, {
      ...initial.draft,
      seed,
      divisions,
      ...(partner && {
        mode: partner.mode,
        openingDate: partner.openingDate,
        preset: partner.preset,
        partner: partnerId!,
      }),
      rules: { ...initial.draft.rules, regularSeasonAutomaticRunner: row.template !== 'coastal' },
    });
    if (partner && partnerId) {
      const source = readDraft(db, partnerId);
      writeDraft(db, partnerId, partner.revision, { ...source.draft, partner: id });
    }
    return managedLeague(db, id);
  });
}

function creationPartner(db: DatabaseSync, row: Record<string, unknown>) {
  const partnerId =
    row.partnerLeagueId === undefined
      ? undefined
      : validateText(row.partnerLeagueId, 'partner league');
  const partner = partnerId ? compatibleLeagueDraft(db, partnerId) : undefined;
  if (partnerId && (!partner || partner.revision !== row.partnerRevision))
    conflict('The partner draft changed or is no longer compatible. Refresh and try again.');
  if (partner && partner.template !== row.template)
    invalid('Choose the compatible league template.');
  return { partnerId, partner };
}

function parseCityCount(value: unknown, fallback: number) {
  const count = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(count) || count < 0 || count > 100)
    invalid('Choose between 0 and 100 cities.');
  return count;
}

function parseDivisionNames(value: unknown, fallback: string[]) {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== 2) invalid('Enter two division names.');
  return value.map((name) => validateText(name, 'division name'));
}

function createDivisions(
  db: DatabaseSync,
  id: string,
  source: ReturnType<typeof generateLeague>['divisions'],
  names: string[],
  cities: ReturnType<typeof leagueCities>,
  nicknames: string[],
  seed: number,
  locale: string,
  classification: LeagueClass,
) {
  let clubIndex = 0;
  return source.map(({ teams }, index) => {
    const name = names[index];
    const divisionId = `${id}-d${index + 1}`;
    db.prepare('INSERT INTO divisions VALUES (?,?,?,?)').run(divisionId, id, name, index + 1);
    return {
      id: divisionId,
      name,
      teams: nicknames.length
        ? teams.map((team, slot) => {
            const city = cities[clubIndex % cities.length];
            const nicknameIndex = clubIndex++;
            const nickname = clubNicknameWithAdjective(
              nicknames[nicknameIndex],
              randomFor(seed, `localized-club-nickname-adjective/${nicknameIndex}`),
            );
            const teamName = `${city.name} ${nickname}`;
            return insertTeam(
              db,
              divisionId,
              {
                name: teamName,
                abbreviation: uniqueAbbreviation(db, teamName, team.abbreviation),
                park: `${city.name} Ballpark`,
                parkId: null,
                cityId: city.id,
                ...generateClubColors(randomFor(seed, `club-colors/${index}/${slot}`)),
              },
              seed + index * 10 + slot,
              locale,
              classification,
            );
          })
        : [],
    };
  });
}

export function saveManagedLeague(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  if (row.accent !== 'forest' && row.accent !== 'coast')
    invalid('Choose an available league accent.');
  return inTransaction(db, () => {
    const league = managedLeague(db, id);
    if (league.revision !== row.revision) conflict();
    const classification = parseClass(row.classification, league.classification ?? 'sun');
    const ecosystem = parseEcosystem(row.ecosystem, league.ecosystem);
    validateLeagueEcosystem(db, id, ecosystem);
    changeClassification(db, id, classification);
    const caps = row.portraitCaps ?? league.portraitCaps;
    if (typeof caps !== 'boolean') invalid('Choose whether players wear caps.');
    const logo = artworkSelection(db, 'logo', row.logoId, league.logoId);
    db.prepare(
      'UPDATE leagues SET name=?,accent=?,color=?,portrait_caps=?,logo_id=?,classification=?,motto=?,ecosystem=?,revision=revision+1 WHERE id=?',
    ).run(
      validateText(row.name, 'league name'),
      row.accent as string,
      row.color === undefined ? league.color : color(row.color),
      Number(caps),
      logo,
      classification,
      parseMotto(row.motto, league.motto),
      ecosystem,
      id,
    );
    replaceDefaultSeasonLogo(db, { kind: 'league', id }, league.logoId, logo);
    return managedLeague(db, id);
  });
}

export function createManagedTeam(db: DatabaseSync, leagueId: string, input: unknown) {
  const row = object(input);
  const { config } = teamFields(db, row, managedLeague(db, leagueId).classification ?? 'sun');
  return inTransaction(db, () => {
    const { draft, revision } = readDraft(db, leagueId);
    if (row.revision !== revision) conflict();
    const division = draft.divisions.find(({ id }) => id === row.divisionId);
    const sizes = draft.divisions.map(({ teams }) => teams.length);
    if (division && isEligibleIsles(sizes) && division.teams.length >= 6)
      invalid('Isle leagues support at most six clubs.');
    if (!division || division.teams.length >= 24)
      invalid('Choose a division with room for another club.');
    const storedDivision =
      db
        .prepare('SELECT id FROM divisions WHERE league_id=? AND id=?')
        .get(leagueId, division.id) ??
      db
        .prepare('SELECT id FROM divisions WHERE league_id=? ORDER BY ordinal LIMIT 1')
        .get(leagueId);
    if (!storedDivision) invalid('The league has no existing division.');
    const team = insertTeam(
      db,
      String(storedDivision.id),
      config,
      randomInt(0, 2 ** 32),
      'en-US',
      managedLeague(db, leagueId).classification ?? 'sun',
    );
    writeDraft(db, leagueId, revision, {
      ...draft,
      divisions: draft.divisions.map((entry) =>
        entry.id === division.id ? { ...entry, teams: [...entry.teams, team] } : entry,
      ),
    });
    return managedTeam(db, team.id);
  });
}

type ClubFields = Pick<
  ManagedTeam,
  | 'name'
  | 'abbreviation'
  | 'park'
  | 'parkId'
  | 'cityId'
  | 'primaryColor'
  | 'secondaryColor'
  | 'motto'
> & { parkRevision?: number };

function teamFields(
  db: DatabaseSync,
  row: Record<string, unknown>,
  classification: LeagueClass,
  previousCityId?: string,
) {
  const city = readCity(db, validateText(row.cityId, 'city'));
  if (!city) invalid('Choose a city for the club.');
  if (!cityCanHost(classification, city.hostTier) && city.id !== previousCityId)
    invalid('Choose a city eligible to host this classification.');
  const abbreviation = validateText(row.abbreviation, 'abbreviation', 8).toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(abbreviation))
    invalid('Use 2–8 letters or digits for the abbreviation.');
  const { parkId, selectedPark, parkRevision } = teamParkSelection(db, row, city.id);
  return {
    city,
    config: {
      abbreviation,
      cityId: city.id,
      name: validateText(row.name, 'club name'),
      park:
        selectedPark?.name ??
        (typeof row.park === 'string' && row.park.trim()
          ? validateText(row.park, 'ballpark')
          : `${city.name} Ballpark`),
      parkId,
      parkRevision,
      primaryColor: color(row.primaryColor),
      secondaryColor: color(row.secondaryColor),
      motto: parseMotto(row.motto),
    },
  };
}

function teamParkSelection(db: DatabaseSync, row: Record<string, unknown>, cityId: string) {
  const parkId =
    row.parkId === undefined || row.parkId === null || row.parkId === ''
      ? null
      : validateText(row.parkId, 'park');
  const selectedPark = parkId ? readPark(db, parkId) : undefined;
  if (parkId && (!selectedPark || selectedPark.cityId !== cityId))
    invalid('Choose a park in the club’s city.');
  const parkRevision = row.parkRevision === undefined ? undefined : Number(row.parkRevision);
  if (
    parkId &&
    (parkRevision === undefined || !Number.isSafeInteger(parkRevision) || parkRevision < 0)
  )
    invalid('Refresh the park choices before saving.');
  return { parkId, selectedPark, parkRevision };
}

function color(value: unknown) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
    invalid('Choose a valid display color.');
  return value.toLowerCase();
}

export function uniqueAbbreviation(
  db: DatabaseSync,
  name: string,
  base: string,
  reserved: ReadonlySet<string> = new Set(),
) {
  const exists = db.prepare('SELECT 1 FROM teams WHERE abbreviation=?');
  const taken = (candidate: string) => reserved.has(candidate) || Boolean(exists.get(candidate));
  const generated = pickAbbreviation(name, taken, '');
  if (generated) return generated;
  for (let index = 0; ; index++) {
    const candidate = index ? `${base}${index}` : base;
    if (!taken(candidate)) return candidate;
  }
}

function insertTeam(
  db: DatabaseSync,
  divisionId: string,
  config: ClubFields,
  seed: number,
  locale: string,
  classification: LeagueClass,
) {
  if (db.prepare('SELECT 1 FROM teams WHERE abbreviation=?').get(config.abbreviation))
    conflict('That club abbreviation is already used.');
  const city = readCity(db, config.cityId)!;
  const id = randomUUID();
  const park = parkForTeam(
    db,
    city.id,
    config.park,
    classification,
    id,
    config.parkId,
    undefined,
    config.parkRevision,
  );
  const style = pick(Object.keys(clubStyles) as ClubStyle[], randomFor(seed, 'club-style'));
  const jerseyStyle = pick(jerseyStyles, randomFor(seed, 'club-jersey'));
  db.prepare(
    `INSERT INTO teams (id,division_id,ordinal,name,location,abbreviation,style,time_zone,city_id,primary_color,secondary_color,jersey_style,park_id)
    VALUES (?,?,(SELECT coalesce(max(ordinal),0)+1 FROM teams WHERE division_id=?),?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    divisionId,
    divisionId,
    config.name,
    city.name,
    config.abbreviation,
    style,
    hostTimeZone(),
    city.id,
    config.primaryColor,
    config.secondaryColor,
    jerseyStyle,
    park.id,
  );
  const defaults = db
    .prepare(
      'SELECT l.letter_logos AS enabled FROM divisions d JOIN leagues l ON l.id=d.league_id WHERE d.id=?',
    )
    .get(divisionId);
  const logo = defaults?.enabled ? defaultLetterLogo(db, config.name) : null;
  db.prepare('UPDATE teams SET motto=?,logo_id=? WHERE id=?').run(config.motto ?? '', logo, id);
  const managerId = createClubManagers(db, id, seed, locale);
  const ecosystem = parseEcosystem(
    db
      .prepare(
        'SELECT l.ecosystem FROM divisions d JOIN leagues l ON l.id=d.league_id WHERE d.id=?',
      )
      .get(divisionId)?.ecosystem,
  );
  const roster = poolGeneratedRoster(
    db,
    generateWorldRoster(db, id, seed, style, locale, classification, ecosystem),
    ecosystem,
  );
  insertRosterPlayers(
    db,
    id,
    roster.lineup,
    roster.rotation,
    roster.bench,
    roster.bullpen,
    roster.existing,
  );
  return { id, cityId: city.id, managerId };
}

export function saveManagedTeam(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  const current = managedTeam(db, id);
  const { config } = teamFields(db, row, current.classification ?? 'sun', current.cityId);
  return inTransaction(db, () => {
    const club = managedTeam(db, id);
    if (club.revision !== row.revision) conflict();
    if (
      db.prepare('SELECT 1 FROM teams WHERE abbreviation=? AND id<>?').get(config.abbreviation, id)
    )
      conflict('That club abbreviation is already used.');
    stageClubPlacement(db, club, config.cityId, row.divisionId, row.draftRevision, row.managerId);
    const park = parkForTeam(
      db,
      config.cityId,
      config.park,
      club.classification ?? 'sun',
      id,
      config.parkId,
      undefined,
      config.parkRevision,
    );
    const selected = artworkSelection(db, 'logo', row.logoId, club.logoId);
    const logo =
      club.defaultLetterLogos && (!selected || isLetterLogo(selected))
        ? defaultLetterLogo(db, config.name)
        : selected;
    const cap = uniformStyle(row.capStyle, club.capStyle, capStyles);
    const jersey = uniformStyle(row.jerseyStyle, club.jerseyStyle, jerseyStyles);
    db.prepare(
      `UPDATE teams SET name=?,abbreviation=?,park_id=?,primary_color=?,secondary_color=?,logo_id=?,
      cap_style=?,jersey_style=?,motto=?,revision=revision+1 WHERE id=?`,
    ).run(
      config.name,
      config.abbreviation,
      park.id,
      config.primaryColor,
      config.secondaryColor,
      logo,
      cap,
      jersey,
      parseMotto(row.motto, club.motto),
      id,
    );
    replaceDefaultSeasonLogo(db, { kind: 'team', id }, club.logoId, logo);
    return managedTeam(db, id);
  });
}

function uniformStyle<T extends string>(value: unknown, current: T, choices: readonly T[]): T {
  if (value === undefined) return current;
  const selected = choices.find((choice) => choice === value);
  if (!selected) invalid('Choose an available uniform style.');
  return selected;
}

function stageClubPlacement(
  db: DatabaseSync,
  club: ManagedTeam,
  cityId: string,
  divisionId: unknown,
  revision: unknown,
  requestedManager: unknown,
) {
  const { draft } = readDraft(db, club.leagueId);
  const source = draft.divisions.find(({ teams }) => teams.some(({ id }) => id === club.id));
  const destination =
    divisionId === undefined ? source : draft.divisions.find(({ id }) => id === divisionId);
  if (divisionId !== undefined && !destination) invalid('Choose a division in this league.');
  if (!source || !destination) return;
  const placement = source.teams.find(({ id }) => id === club.id)!;
  const managerId = setupManager(db, club.id, requestedManager, placement.managerId);
  if (
    source.id === destination.id &&
    placement.cityId === cityId &&
    placement.managerId === managerId
  )
    return;
  if (
    managerId &&
    draft.divisions.some((division) =>
      division.teams.some((team) => team.id !== club.id && team.managerId === managerId),
    )
  )
    invalid('A manager can be assigned to only one club in a season.');
  if (source.id !== destination.id && destination.teams.length >= 12)
    invalid('Choose a division with room for another club.');
  const divisions = draft.divisions.map((division) => {
    if (source.id === destination.id && division.id === source.id) {
      return {
        ...division,
        teams: division.teams.map((team) =>
          team.id === club.id ? { ...team, cityId, managerId } : team,
        ),
      };
    }
    const teams = division.teams.filter(({ id }) => id !== club.id);
    return {
      ...division,
      teams:
        division.id === destination.id ? [...teams, { id: club.id, cityId, managerId }] : teams,
    };
  });
  writeDraft(db, club.leagueId, revision, { ...draft, divisions });
}

export function removeTeam(db: DatabaseSync, id: string, revision: unknown) {
  return inTransaction(db, () => {
    const club = managedTeam(db, id);
    if (db.prepare('SELECT 1 FROM season_clubs WHERE team_id=? LIMIT 1').get(id))
      conflict('Schedule a season-end closure for a published club.');
    assertNoFarmAffiliations(db, [id]);
    const { draft } = readDraft(db, club.leagueId);
    writeDraft(db, club.leagueId, revision, {
      ...draft,
      divisions: draft.divisions.map((division) => ({
        ...division,
        teams: division.teams.filter((team) => team.id !== id),
      })),
    });
    closeClubFinance(db, id, 'deleted-draft-club', Date.now(), true);
    detachClubInjuries(db, id);
    db.prepare('DELETE FROM player_memberships WHERE team_id=?').run(id);
    db.prepare('DELETE FROM teams WHERE id=?').run(id);
    return { archived: false };
  });
}

export function removeLeague(db: DatabaseSync, id: string, revision: unknown) {
  return inTransaction(db, () => {
    const league = managedLeague(db, id);
    if (league.revision !== revision) conflict();
    if (
      db
        .prepare(`SELECT 1 FROM league_drafts WHERE json_extract(configuration,'$.partner')=?`)
        .get(id)
    )
      conflict('Remove this league from its partner draft first.');
    if (league.season !== null) {
      conflict('Schedule a season-end closure for a published league.');
    }
    const teams = managedTeams(db, id);
    assertNoFarmAffiliations(
      db,
      teams.map(({ id: teamId }) => teamId),
    );
    for (const team of teams) {
      closeClubFinance(db, team.id, 'deleted-draft-league', Date.now(), true);
      detachClubInjuries(db, String(team.id));
      db.prepare('DELETE FROM player_memberships WHERE team_id=?').run(String(team.id));
      db.prepare('DELETE FROM teams WHERE id=?').run(String(team.id));
    }
    db.prepare('DELETE FROM league_drafts WHERE league_id=?').run(id);
    db.prepare('DELETE FROM divisions WHERE league_id=?').run(id);
    db.prepare('DELETE FROM leagues WHERE id=?').run(id);
    return 'Deleted draft league';
  });
}

function assertNoFarmAffiliations(db: DatabaseSync, teamIds: readonly string[]) {
  if (!teamIds.length) return;
  const placeholders = teamIds.map(() => '?').join(',');
  if (
    db
      .prepare(
        `SELECT 1 FROM club_farm_links WHERE parent_team_id IN (${placeholders})
         OR farm_team_id IN (${placeholders}) LIMIT 1`,
      )
      .get(...teamIds, ...teamIds)
  )
    conflict('Reconcile farm affiliations before removing or archiving a club.');
}

function setupManager(
  db: DatabaseSync,
  clubId: string,
  value: unknown,
  previous?: string,
): string | undefined {
  if (value === undefined) return previous;
  if (value === '') return undefined;
  if (
    typeof value !== 'string' ||
    !clubManagerOptions(db, clubId).some((manager) => manager.id === value)
  )
    invalid('Choose an available manager for this club.');
  return value;
}
