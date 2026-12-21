import { uniqueAbbreviation } from '#server/application/management/leagues/clubs';
import { generateDraftPlayer } from '#server/world/seeding/players/roster';
import { originGenerator } from '#server/baseball/players/origin/origin';
import type { Position } from '#models/exhibition';
import { localeGroupId, resolveGroupedLocale } from '#helpers/generation/locale-groups';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreationPlayer,
  CreationTeam,
  LeagueCreation,
  CreationOptions,
} from '#models/league/creation';
import {
  generateWorldRoster,
  worldPlayerProjector,
} from '#server/world/seeding/players/world-roster';
import { eligibleLeagueCities } from '#server/application/management/leagues/league-cities';
import { compatibleLeagueDraft } from '#server/application/management/leagues/compatible';
import { generateClubColors } from '#data/generation/club-colors';
import { clubStyles, defaultLeagueRules } from '#data/generation/league-defaults';
import { localizedClubNamesFor } from '#data/generation/localized-club-names';
import { pick, randomFor, sampleDistinct } from '#helpers/generation/selection';
import { clubNicknameWithAdjective } from '#server/world/seeding/club-name';
import { jerseyStyles } from '#models/artwork';
import { previewNames, readWorldSettings } from '#server/application/management/world/world';
import { readCities } from '#server/world/cities/repository';
import { clubManagerOptions } from '#server/baseball/league/managers/assignments';
import { object, invalid, conflict } from '#server/application/management/errors';
import { parseClass } from '#server/application/management/leagues/classification';
import { parseEcosystem } from '#server/baseball/players/ecosystems';
import { validateCreation } from './validation.ts';
import { readAllParks, findParkForTeam } from '#server/world/cities/parks/repository';
import { generateParkProposal } from '#data/generation/park-venues';
import { fillSetupFromPool } from './player-pool.ts';

export function creationOptions(db: DatabaseSync): CreationOptions {
  const world = readWorldSettings(db);
  const available = new Set(clubManagerOptions(db, '').map(({ id }) => id));
  return {
    partners: db
      .prepare('SELECT id,name FROM leagues WHERE archived=0 ORDER BY name')
      .all()
      .flatMap((league) => {
        const partner = compatibleLeagueDraft(db, String(league.id));
        return partner ? [{ ...partner, id: String(league.id), name: String(league.name) }] : [];
      }),
    cities: readCities(db),
    parks: readAllParks(db),
    worldRevision: world.revision,
    managers: db
      .prepare('SELECT id,name,revision FROM managers ORDER BY name,id')
      .all()
      .filter(({ id }) => available.has(String(id))) as unknown as CreationOptions['managers'],
  };
}

export function previewTeam(
  db: DatabaseSync,
  config: LeagueCreation,
  team: CreationTeam,
): CreationTeam {
  const excluded = new Set(
    config.teams
      .filter((other) => other.id !== team.id)
      .flatMap((other) =>
        other.players.flatMap((player) => (player.kind === 'existing' ? [player.playerId] : [])),
      ),
  );
  return fillSetupFromPool(db, [generateTeam(db, config, team)], excluded, config.ecosystem)[0];
}

export function regenerateCreationRosters(
  db: DatabaseSync,
  config: LeagueCreation,
): LeagueCreation {
  const teams = config.teams.map((team) =>
    generateTeam(db, config, { ...team, generation: team.generation + 1 }),
  );
  return { ...config, teams: fillSetupFromPool(db, teams, undefined, config.ecosystem) };
}

/** Replace a staged club while retaining its draft reference and division. */
export function regenerateCreationClub(
  db: DatabaseSync,
  config: LeagueCreation,
  team: CreationTeam,
): CreationTeam {
  const generation = team.generation + 1;
  const key = `club-reroll/${team.id}/${generation}`;
  const others = config.teams.filter(({ id }) => id !== team.id);
  const cities = eligibleLeagueCities(db, config.classification);
  const unused = cities.filter((city) => !others.some(({ cityId }) => cityId === city.id));
  const candidates = unused.length ? unused : cities;
  const different = candidates.filter(({ id }) => id !== team.cityId);
  const city =
    different.length || candidates.length
      ? pick(different.length ? different : candidates, randomFor(config.seed, key + '/city'))
      : undefined;
  const locale = resolveGroupedLocale(config.locale, config.seed, `${team.id}/locale`);
  const names = localizedClubNamesFor(locale);
  const nickname = clubNicknameWithAdjective(
    pick(names, randomFor(config.seed, key + '/nickname')),
    randomFor(config.seed, key + '/adjective'),
  );
  const name = city ? `${city.name} ${nickname}` : nickname;
  const abbreviation = uniqueAbbreviation(
    db,
    name,
    'CLB',
    new Set(others.map((t) => t.abbreviation)),
  );
  const park = city ? findParkForTeam(db, city.id, config.classification) : undefined;
  const replacement: CreationTeam = {
    id: team.id,
    divisionId: team.divisionId,
    generation,
    name,
    abbreviation,
    motto: '',
    cityId: city?.id ?? '',
    cityRevision: city?.revision,
    park: park?.name ?? (city ? `${city.name} Ballpark` : ''),
    parkId: park?.id ?? null,
    parkRevision: park?.revision,
    parkProposal:
      city && !park
        ? generateParkProposal(city.tier, randomFor(config.seed, key + '/park'), {
            world: String(config.seed),
            park: key,
          })
        : undefined,
    ...generateClubColors(randomFor(config.seed, key + '/colors')),
    style: pick(
      Object.keys(clubStyles) as CreationTeam['style'][],
      randomFor(config.seed, key + '/style'),
    ),
    logoId: null,
    capStyle: '1',
    jerseyStyle: pick(jerseyStyles, randomFor(config.seed, key + '/jersey')),
    players: [],
  };
  return previewTeam(db, config, replacement);
}

function generateTeam(db: DatabaseSync, config: LeagueCreation, team: CreationTeam): CreationTeam {
  const roster = generateWorldRoster(
    db,
    `${team.id}/generation/${team.generation}`,
    config.seed,
    team.style,
    resolveGroupedLocale(config.locale, config.seed, `${team.id}/locale`),
    config.classification,
    config.ecosystem,
  );
  const players: CreationPlayer[] = [];
  for (const [role, list, offset] of [
    ['batter', roster.lineup, 0],
    ['batter', roster.bench, 9],
    ['pitcher', roster.rotation, 0],
    ['pitcher', roster.bullpen, 5],
  ] as const)
    list.forEach((profile, index) =>
      players.push({
        kind: 'generated',
        key: profile.id,
        role,
        slot: offset + index + 1,
        profile: { ...profile },
      }),
    );
  return { ...team, players };
}

function templateClubCount(
  template: unknown,
  partner: ReturnType<typeof compatibleLeagueDraft>,
): number {
  if (template === 'isles') return partner?.template === 'isles' ? (partner.clubCount ?? 4) : 4;
  return { empty: 0, coastal: 12, continental: 10 }[
    template as 'empty' | 'coastal' | 'continental'
  ];
}

/** No permanent IDs, player rows, city rows or memberships are allocated here. */
export function previewCreation(db: DatabaseSync, input: unknown): LeagueCreation {
  const { row, id, template, seed, locale, classification, world, partner } = previewRequest(
    db,
    input,
  );
  const cities = eligibleLeagueCities(db, classification);
  const count = templateClubCount(template, partner);
  const names = sampleDistinct(
    localizedClubNamesFor(resolveGroupedLocale(locale, seed, `${id}/club-locale`)),
    count,
    randomFor(seed, 'localized-clubs'),
  ).map((nickname, index) =>
    clubNicknameWithAdjective(
      nickname,
      randomFor(seed, `localized-club-nickname-adjective/${index}`),
    ),
  );
  const divisions = (template === 'isles' ? ['Isles'] : ['North', 'South']).map((name, index) => ({
    id: `${id}-d${index + 1}`,
    name,
  }));
  const config: LeagueCreation = {
    version: 1,
    seed,
    locale,
    worldRevision: world.revision,
    name:
      typeof row.name === 'string' && row.name.trim()
        ? row.name
        : previewNames(world, seed, resolveGroupedLocale(locale, seed, `${id}/league-locale`))[0]
            .league,
    classification,
    ecosystem: parseEcosystem(row.ecosystem),
    motto: '',
    color: '#295444',
    accent: 'forest',
    logoId: null,
    portraitCaps: true,
    defaultLetterLogos: false,
    divisions,
    teams: [],
    season: {
      seed,
      preset: partner?.preset ?? 'full',
      mode: partner?.mode ?? 'constant',
      openingDate: partner?.openingDate ?? '',
      partner: row.partnerLeagueId ? String(row.partnerLeagueId) : '',
      rules: { ...defaultLeagueRules, regularSeasonAutomaticRunner: template !== 'coastal' },
    },
    partnerRevision: partner?.revision,
  };
  const abbreviations = new Set<string>();
  const teams = names.map((nickname, index): CreationTeam => {
    const city = cities[index % Math.max(1, cities.length)];
    const park = city ? findParkForTeam(db, city.id, classification) : undefined;
    const teamId = `${id}-t${index + 1}`;
    const teamName = city ? `${city.name} ${nickname}` : nickname;
    const abbreviation = uniqueAbbreviation(db, teamName, `T${index + 1}`, abbreviations);
    abbreviations.add(abbreviation);
    const team: CreationTeam = {
      id: teamId,
      divisionId: divisions[divisions.length === 1 ? 0 : Math.floor(index / (count / 2))].id,
      name: teamName,
      motto: '',
      abbreviation,
      park: park?.name ?? (city ? `${city.name} Ballpark` : ''),
      parkId: park?.id ?? null,
      parkRevision: park?.revision,
      parkProposal:
        city && !park
          ? generateParkProposal(city.tier, randomFor(seed, `park-walls/${teamId}`), {
              world: String(seed),
              park: teamId,
            })
          : undefined,
      cityId: city?.id ?? '',
      cityRevision: city?.revision,
      ...generateClubColors(randomFor(seed, `club-colors/${index}`)),
      style: pick(
        Object.keys(clubStyles) as CreationTeam['style'][],
        randomFor(seed, `club-style/${index}`),
      ),
      logoId: null,
      capStyle: '1',
      jerseyStyle: pick(jerseyStyles, randomFor(seed, `club-jersey/${index}`)),
      generation: 0,
      players: [],
    };
    return generateTeam(db, config, team);
  });
  return validateCreation({
    ...config,
    teams: fillSetupFromPool(db, teams, undefined, config.ecosystem),
  });
}

export function previewPlayer(
  db: DatabaseSync,
  config: LeagueCreation,
  input: unknown,
): CreationPlayer {
  const row = object(input);
  if (
    (row.role !== 'batter' && row.role !== 'pitcher') ||
    typeof row.key !== 'string' ||
    !row.key ||
    !Number.isSafeInteger(row.slot) ||
    Number(row.slot) < 1 ||
    Number(row.slot) > 64
  )
    invalid('Choose a player role and slot.');
  if (
    row.role === 'batter' &&
    row.position !== undefined &&
    !['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'].includes(String(row.position))
  )
    invalid('Choose a supported position.');
  const generated = generateDraftPlayer({
    id: row.key,
    seed: config.seed,
    role: row.role,
    position: row.role === 'batter' ? ((row.position ?? 'DH') as Position) : undefined,
    originFor: originGenerator(db, config.seed),
    ecosystem: config.ecosystem,
    locale: resolveGroupedLocale(config.locale, config.seed, `${row.key}/locale`),
  });
  const profile = worldPlayerProjector(
    db,
    config.seed,
    resolveGroupedLocale(config.locale, config.seed, `${row.key}/locale`),
  )(generated);
  return {
    key: row.key,
    kind: 'generated',
    role: row.role,
    slot: Number(row.slot),
    profile: { ...profile },
  };
}

function previewRequest(db: DatabaseSync, input: unknown) {
  const row = object(input);
  const id = typeof row.id === 'string' ? row.id : 'preview';
  const template = row.template ?? 'continental';
  if (!['empty', 'continental', 'coastal', 'isles'].includes(String(template)))
    invalid('Choose a supported league template.');
  const seed = row.seed === undefined ? 2000 : Number(row.seed);
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    invalid('Enter an unsigned generation seed.');
  const locale = typeof row.locale === 'string' ? row.locale : 'en-US';
  if (!localeGroupId(locale)) invalid('Choose a supported generation locale.');
  const classification = parseClass(row.classification);
  const world = readWorldSettings(db, true);
  const partner = row.partnerLeagueId
    ? compatibleLeagueDraft(db, String(row.partnerLeagueId))
    : null;
  if (row.partnerLeagueId && (!partner || row.partnerRevision !== partner.revision))
    conflict('The partner draft changed. Refresh and try again.');
  return { row, id, template, seed, locale, classification, world, partner };
}
