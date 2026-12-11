import { jerseyStyles } from '#models/artwork';
import type { CreationPlayer, CreationTeam, LeagueCreation } from '#models/league/creation';
import type { SeasonDraft } from '#models/management';
import { schedulingModes } from '#models/league/league';
import { object, invalid } from '#server/management/errors';
import { parseClass, parseMotto } from '#server/management/leagues/classification';
import { parkQuirkCatalog } from '#models/park-quirks';
import { parkTiers, type ParkProposal } from '#models/park';
import { parkVenueTuning } from '#data/generation/park-venues';

export function text(value: unknown, limit = 120): string {
  if (typeof value !== 'string' || value.length > limit)
    invalid('Enter text within the field limit.');
  return value.trim();
}
function integer(value: unknown, maximum = 0xffffffff): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > maximum)
    invalid('Enter a valid whole number.');
  return value;
}
function optionalRevision(value: unknown) {
  return value === undefined ? undefined : integer(value);
}
export function displayColor(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
    invalid('Choose a valid display color.');
  return value.toLowerCase();
}
function list(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum)
    invalid('The setup contains too many records.');
  return value;
}
function parkProposal(input: unknown): ParkProposal {
  const row = object(input);
  const wallDistances = object(row.wallDistances);
  const distance = (key: 'leftField' | 'centerField' | 'rightField') => {
    const value = integer(wallDistances[key], parkVenueTuning.wallDistanceBounds.maximumFeet);
    if (value < parkVenueTuning.wallDistanceBounds.minimumFeet)
      invalid('Wall distances must be from 250 to 500 feet.');
    return value;
  };
  if (!parkTiers.includes(row.tier as (typeof parkTiers)[number]))
    invalid('Choose a valid park tier.');
  const quirks = list(row.quirks, parkQuirkCatalog.length).map((value) => {
    const quirk = object(value);
    const definition = parkQuirkCatalog.find((entry) => entry.key === quirk.key);
    if (
      !definition ||
      typeof quirk.strength !== 'number' ||
      !Number.isFinite(quirk.strength) ||
      quirk.strength < definition.strength[0] ||
      quirk.strength > definition.strength[1]
    )
      invalid('Choose valid park quirks and strengths.');
    return { key: definition.key, strength: quirk.strength };
  });
  if (new Set(quirks.map(({ key }) => key)).size !== quirks.length)
    invalid('Keep park quirks distinct.');
  return {
    capacity: integer(row.capacity, 100000),
    tier: row.tier as ParkProposal['tier'],
    wallDistances: {
      leftField: distance('leftField'),
      centerField: distance('centerField'),
      rightField: distance('rightField'),
    },
    quirks,
  };
}
function distinct(ids: readonly string[]) {
  if (new Set(ids).size !== ids.length) invalid('Keep setup references distinct.');
}
function player(input: unknown): CreationPlayer {
  const row = object(input);
  if (row.role !== 'batter' && row.role !== 'pitcher') invalid('Choose a player role.');
  const base = { key: text(row.key, 160), role: row.role, slot: integer(row.slot, 64) } as const;
  if (!base.key || base.slot < 1) invalid('Choose a stable player reference and roster slot.');
  if (row.kind === 'generated') return { ...base, kind: 'generated', profile: object(row.profile) };
  if (row.kind !== 'existing') invalid('Choose generated or existing players.');
  return {
    ...base,
    kind: 'existing',
    playerId: text(row.playerId),
    revision: integer(row.revision),
    name: text(row.name),
  };
}
function team(input: unknown): CreationTeam {
  const row = object(input);
  const style = row.style;
  if (!['balanced', 'contact', 'power', 'groundBall', 'strikeout'].includes(String(style)))
    invalid('Choose a supported club style.');
  if (
    !['1', '2'].includes(String(row.capStyle)) ||
    !jerseyStyles.some((style) => style === row.jerseyStyle)
  )
    invalid('Choose supported uniforms.');
  const players = list(row.players, 64).map(player);
  distinct(players.map((entry) => entry.key));
  distinct(players.map((entry) => `${entry.role}/${entry.slot}`));
  return {
    id: text(row.id),
    divisionId: text(row.divisionId),
    name: text(row.name),
    motto: parseMotto(row.motto),
    abbreviation: text(row.abbreviation, 8).toUpperCase(),
    park: text(row.park),
    parkId: row.parkId == null || row.parkId === '' ? null : text(row.parkId),
    parkRevision: optionalRevision(row.parkRevision),
    parkProposal: row.parkProposal === undefined ? undefined : parkProposal(row.parkProposal),
    cityId: text(row.cityId),
    cityRevision: optionalRevision(row.cityRevision),
    primaryColor: displayColor(row.primaryColor),
    secondaryColor: displayColor(row.secondaryColor),
    style: style as CreationTeam['style'],
    logoId: row.logoId === null ? null : text(row.logoId),
    capStyle: row.capStyle as CreationTeam['capStyle'],
    jerseyStyle: row.jerseyStyle as CreationTeam['jerseyStyle'],
    managerId: row.managerId === undefined ? undefined : text(row.managerId),
    managerRevision: optionalRevision(row.managerRevision),
    generation: integer(row.generation),
    players,
  };
}
function season(input: unknown): LeagueCreation['season'] {
  const row = object(input),
    rules = object(row.rules);
  if (
    !schedulingModes.includes(row.mode as SeasonDraft['mode']) ||
    (row.preset !== 'full' && row.preset !== 'short' && row.preset !== 'quarter')
  )
    invalid('Choose a supported season format.');
  for (const key of [
    'designatedHitter',
    'regularSeasonAutomaticRunner',
    'postseasonAutomaticRunner',
  ])
    if (typeof rules[key] !== 'boolean') invalid('Choose a value for each playing rule.');
  return {
    seed: integer(row.seed),
    mode: row.mode as SeasonDraft['mode'],
    preset: row.preset,
    openingDate: text(row.openingDate),
    partner: text(row.partner),
    rules: {
      regulationInnings: 9,
      designatedHitter: rules.designatedHitter as boolean,
      regularSeasonAutomaticRunner: rules.regularSeasonAutomaticRunner as boolean,
      postseasonAutomaticRunner: rules.postseasonAutomaticRunner as boolean,
      emergencyPitchingMargin: integer(rules.emergencyPitchingMargin ?? 8, 30) || 8,
    },
  };
}
/** Save incomplete, bounded setups. Cross-record eligibility is checked again at completion. */
export function validateCreation(input: unknown): LeagueCreation {
  const row = object(input);
  if (row.version !== 1) invalid('This setup version is not supported.');
  if (row.accent !== 'forest' && row.accent !== 'coast')
    invalid('Choose a supported league accent.');
  if (typeof row.portraitCaps !== 'boolean') invalid('Choose whether players wear caps.');
  if (row.defaultLetterLogos !== undefined && typeof row.defaultLetterLogos !== 'boolean')
    invalid('Choose whether to use default letter logos.');
  const divisions = list(row.divisions, 4).map((input) => {
    const row = object(input);
    return { id: text(row.id), name: text(row.name) };
  });
  const teams = list(row.teams, 24).map(team);
  distinct(divisions.map(({ id }) => id));
  distinct(teams.map(({ id }) => id));
  if (
    divisions.some(({ id }) => !id) ||
    teams.some(
      ({ id, divisionId }) => !id || !divisions.some((division) => division.id === divisionId),
    )
  )
    invalid('Choose a division for each staged club.');
  return {
    version: 1,
    seed: integer(row.seed),
    locale: text(row.locale, 32),
    worldRevision: integer(row.worldRevision),
    name: text(row.name),
    motto: parseMotto(row.motto),
    classification: parseClass(row.classification),
    accent: row.accent,
    color: displayColor(row.color),
    logoId: row.logoId === null ? null : text(row.logoId),
    portraitCaps: row.portraitCaps,
    defaultLetterLogos: row.defaultLetterLogos === true,
    divisions,
    teams,
    season: season(row.season),
    partnerRevision: optionalRevision(row.partnerRevision),
  };
}
