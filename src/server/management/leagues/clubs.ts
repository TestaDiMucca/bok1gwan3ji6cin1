import { generateClubColors } from '#data/generation/club-colors';
import { artworkSelection } from '#server/management/artwork/artwork';
import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import { localizedClubNames } from '#data/generation/localized-club-names';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedTeam } from '#models/management';
import { capStyles, jerseyStyles } from '#models/artwork';
import { generateLeague } from '#server/seeding/league';
import { generateRoster } from '#server/seeding/players/roster';
import { insertRosterPlayers } from '#server/seeding/players/store-roster';
import { inTransaction } from '#server/storage/database';
import { conflict, invalid, missing, object, validateText } from '#server/management/errors';
import { managedLeague, readDraft, writeDraft } from './drafts.ts';
import { previewNames, readCity, readWorld } from '#server/management/world/world';
import { leagueCities } from './league-cities.ts';

const clubQuery = `SELECT t.id,t.name,t.abbreviation,t.park,t.city_id AS cityId,t.primary_color AS primaryColor,
  t.secondary_color AS secondaryColor,t.logo_id AS logoId,t.revision,d.league_id AS leagueId,l.portrait_caps AS portraitCaps,
  t.cap_style AS capStyle,t.jersey_style AS jerseyStyle
  FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id`;

export function managedTeams(db: DatabaseSync, leagueId: string): ManagedTeam[] {
  return db
    .prepare(`${clubQuery} WHERE d.league_id=? ORDER BY t.name`)
    .all(leagueId)
    .map((row) => ({ ...row, portraitCaps: Boolean(row.portraitCaps) }) as unknown as ManagedTeam);
}

export function managedTeam(db: DatabaseSync, id: string): ManagedTeam {
  const team = db.prepare(`${clubQuery} WHERE t.id=?`).get(id) as ManagedTeam | undefined;
  if (!team) missing('Club not found.');
  return { ...team, portraitCaps: Boolean(team.portraitCaps) };
}

export function managedLeagues(db: DatabaseSync) {
  return db
    .prepare('SELECT id FROM leagues ORDER BY name')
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
  const settings = readWorld(db, true);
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
  return inTransaction(db, () => {
    db.prepare('INSERT INTO leagues(id,name,accent) VALUES (?,?,?)').run(
      id,
      name,
      generated.accent ?? 'forest',
    );
    const initial = readDraft(db, id);
    const cities = leagueCities(db, settings, Math.max(cityCount, clubCount ? 1 : 0), seed, locale);
    const nicknames = sampleDistinct(
      localizedClubNames[locale] ?? localizedClubNames['en-US'],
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
    );
    writeDraft(db, id, initial.revision, {
      ...initial.draft,
      seed,
      divisions,
      rules: { ...initial.draft.rules, regularSeasonAutomaticRunner: row.template !== 'coastal' },
    });
    return managedLeague(db, id);
  });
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
            const nickname = nicknames[clubIndex++];
            return insertTeam(
              db,
              divisionId,
              {
                name: `${city.name} ${nickname}`,
                abbreviation: uniqueAbbreviation(db, team.abbreviation),
                park: `${city.name} Ballpark`,
                cityId: city.id,
                ...generateClubColors(randomFor(seed, `club-colors/${index}/${slot}`)),
              },
              seed + index * 10 + slot,
              locale,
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
    const caps = row.portraitCaps ?? league.portraitCaps;
    if (typeof caps !== 'boolean') invalid('Choose whether players wear caps.');
    const logo = artworkSelection(db, 'logo', row.logoId, league.logoId);
    db.prepare(
      'UPDATE leagues SET name=?,accent=?,portrait_caps=?,logo_id=?,revision=revision+1 WHERE id=?',
    ).run(validateText(row.name, 'league name'), row.accent as string, Number(caps), logo, id);
    return managedLeague(db, id);
  });
}

export function createManagedTeam(db: DatabaseSync, leagueId: string, input: unknown) {
  const row = object(input);
  const { config } = teamFields(db, row);
  return inTransaction(db, () => {
    const { draft, revision } = readDraft(db, leagueId);
    if (row.revision !== revision) conflict();
    const division = draft.divisions.find(({ id }) => id === row.divisionId);
    if (!division || division.teams.length >= 12)
      invalid('Choose a division with room for another club.');
    const team = insertTeam(db, division.id, config, randomInt(0, 2 ** 32), 'en-US');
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
  'name' | 'abbreviation' | 'park' | 'cityId' | 'primaryColor' | 'secondaryColor'
>;

function teamFields(db: DatabaseSync, row: Record<string, unknown>) {
  const city = readCity(db, validateText(row.cityId, 'city'));
  if (!city) invalid('Choose a city for the club.');
  const abbreviation = validateText(row.abbreviation, 'abbreviation', 8).toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(abbreviation))
    invalid('Use 2–8 letters or digits for the abbreviation.');
  return {
    city,
    config: {
      abbreviation,
      cityId: city.id,
      name: validateText(row.name, 'club name'),
      park: validateText(row.park, 'ballpark'),
      primaryColor: color(row.primaryColor),
      secondaryColor: color(row.secondaryColor),
    },
  };
}

function color(value: unknown) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
    invalid('Choose a valid display color.');
  return value.toLowerCase();
}

function uniqueAbbreviation(db: DatabaseSync, base: string) {
  const exists = db.prepare('SELECT 1 FROM teams WHERE abbreviation=?');
  for (let index = 0; ; index++) {
    const candidate = index ? `${base}${index}` : base;
    if (!exists.get(candidate)) return candidate;
  }
}

function insertTeam(
  db: DatabaseSync,
  divisionId: string,
  config: ClubFields,
  seed: number,
  locale: string,
) {
  if (db.prepare('SELECT 1 FROM teams WHERE abbreviation=?').get(config.abbreviation))
    conflict('That club abbreviation is already used.');
  const city = readCity(db, config.cityId)!;
  const id = randomUUID();
  db.prepare(
    `INSERT INTO teams (id,division_id,ordinal,name,location,abbreviation,park,style,time_zone,city_id,primary_color,secondary_color)
    VALUES (?,?,(SELECT coalesce(max(ordinal),0)+1 FROM teams WHERE division_id=?),?,?,?,?,'balanced',?,?,?,?)`,
  ).run(
    id,
    divisionId,
    divisionId,
    config.name,
    city.name,
    config.abbreviation,
    config.park,
    city.timeZone,
    city.id,
    config.primaryColor,
    config.secondaryColor,
  );
  const roster = generateRoster({ teamId: id, seed, style: 'balanced' });
  const settings = readWorld(db, true);
  const apply = <T extends { id: string; firstName: string; lastName: string; name: string }>(
    players: readonly T[],
  ): T[] => {
    if (!settings.pools.some(({ kind }) => kind === 'first' || kind === 'last'))
      return [...players];
    return players.map((player) => {
      const nameSeed = Math.floor(randomFor(seed, player.id)() * 2 ** 32);
      const { firstName, lastName } = previewNames(settings, nameSeed, locale)[0];
      return { ...player, locale, firstName, lastName, name: `${firstName} ${lastName}` };
    });
  };
  insertRosterPlayers(
    db,
    id,
    apply(roster.lineup),
    apply(roster.rotation),
    apply(roster.bench),
    apply(roster.bullpen),
  );
  return { id, cityId: city.id };
}

export function saveManagedTeam(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  const { config } = teamFields(db, row);
  return inTransaction(db, () => {
    const club = managedTeam(db, id);
    if (club.revision !== row.revision) conflict();
    if (
      db.prepare('SELECT 1 FROM teams WHERE abbreviation=? AND id<>?').get(config.abbreviation, id)
    )
      conflict('That club abbreviation is already used.');
    stageClubPlacement(db, club, config.cityId, row.divisionId, row.draftRevision);
    const logo = artworkSelection(db, 'logo', row.logoId, club.logoId);
    const cap = uniformStyle(row.capStyle, club.capStyle, capStyles);
    const jersey = uniformStyle(row.jerseyStyle, club.jerseyStyle, jerseyStyles);
    db.prepare(
      `UPDATE teams SET name=?,abbreviation=?,park=?,primary_color=?,secondary_color=?,logo_id=?,
      cap_style=?,jersey_style=?,revision=revision+1 WHERE id=?`,
    ).run(
      config.name,
      config.abbreviation,
      config.park,
      config.primaryColor,
      config.secondaryColor,
      logo,
      cap,
      jersey,
      id,
    );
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
) {
  const { draft } = readDraft(db, club.leagueId);
  const source = draft.divisions.find(({ teams }) => teams.some(({ id }) => id === club.id));
  const destination =
    divisionId === undefined ? source : draft.divisions.find(({ id }) => id === divisionId);
  if (divisionId !== undefined && !destination) invalid('Choose a division in this league.');
  const placement = source?.teams.find(({ id }) => id === club.id);
  if (!source || !destination || (source.id === destination.id && placement?.cityId === cityId))
    return;
  if (source.id !== destination.id && destination.teams.length >= 12)
    invalid('Choose a division with room for another club.');
  const divisions = draft.divisions.map((division) => {
    if (source.id === destination.id && division.id === source.id) {
      return {
        ...division,
        teams: division.teams.map((team) => (team.id === club.id ? { id: club.id, cityId } : team)),
      };
    }
    const teams = division.teams.filter(({ id }) => id !== club.id);
    return {
      ...division,
      teams: division.id === destination.id ? [...teams, { id: club.id, cityId }] : teams,
    };
  });
  writeDraft(db, club.leagueId, revision, { ...draft, divisions });
}

export function removeTeam(db: DatabaseSync, id: string, revision: unknown) {
  return inTransaction(db, () => {
    const club = managedTeam(db, id);
    const { draft } = readDraft(db, club.leagueId);
    writeDraft(db, club.leagueId, revision, {
      ...draft,
      divisions: draft.divisions.map((division) => ({
        ...division,
        teams: division.teams.filter((team) => team.id !== id),
      })),
    });
    if (db.prepare('SELECT 1 FROM season_clubs WHERE team_id=? LIMIT 1').get(id))
      return { archived: true };
    db.prepare('DELETE FROM roster_players WHERE team_id=?').run(id);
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
      if (!league.canPublish) conflict('Finish the current season before archiving the league.');
      db.prepare('UPDATE leagues SET archived=1,revision=revision+1 WHERE id=?').run(id);
      return 'Archived league';
    }
    const teams = managedTeams(db, id);
    for (const team of teams) {
      db.prepare('DELETE FROM roster_players WHERE team_id=?').run(String(team.id));
      db.prepare('DELETE FROM teams WHERE id=?').run(String(team.id));
    }
    db.prepare('DELETE FROM league_drafts WHERE league_id=?').run(id);
    db.prepare('DELETE FROM divisions WHERE league_id=?').run(id);
    db.prepare('DELETE FROM leagues WHERE id=?').run(id);
    return 'Deleted draft league';
  });
}
